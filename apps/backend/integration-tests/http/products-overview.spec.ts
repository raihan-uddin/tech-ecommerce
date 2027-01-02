import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /admin/products-overview (issue 306)", () => {
      let owner: Record<string, string>;
      let writer: Record<string, string>;
      let seeded: Awaited<ReturnType<typeof seedStore>>;

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        writer = (await staffUser(container, "writer")).headers; // catalogue.view, no stock.view

        const product = (
          title: string,
          sku: string,
          over: Record<string, unknown> = {},
          manage_inventory = true,
        ) => ({
          title,
          handle: title.toLowerCase().replace(/\s+/g, "-"),
          status: ProductStatus.PUBLISHED,
          thumbnail: "https://cdn.example.com/photo.jpg",
          description: "Written by the shop.",
          metadata: { seo_title: "Title", seo_description: "Description" },
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              sku,
              options: { Default: "Default" },
              manage_inventory,
              prices: [{ currency_code: "bdt", amount: 3000 }],
            },
          ],
          ...over,
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              // Complete, stock not tracked: in stock.
              product("Alpha camera", "SKU-A", {}, false),
              // No stock level at all: out of stock. Draft.
              product("Bravo camera", "SKU-B", { status: ProductStatus.DRAFT }),
              // 2 in stock: low (the default threshold is 4). No SEO description.
              product("Charlie recorder", "SKU-C", { metadata: { seo_title: "Only a title" } }),
              // 10 in stock. No description, no photo, hidden from Google.
              product("Delta recorder", "SKU-D", {
                description: "",
                thumbnail: null,
                metadata: {
                  seo_title: "Title",
                  seo_description: "Description",
                  needs_photo: true,
                  seo_noindex: true,
                },
              }),
            ],
          },
        });
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["sku", "inventory_items.inventory_item_id"],
          filters: { product_id: result.map((p) => p.id) },
        });
        const item = (sku: string) =>
          (data as { sku: string; inventory_items: { inventory_item_id: string }[] }[]).find(
            (v) => v.sku === sku,
          )!.inventory_items[0]!.inventory_item_id;
        const levels = await api.post(
          "/admin/inventory-items/location-levels/batch",
          {
            create: [
              {
                inventory_item_id: item("SKU-C"),
                location_id: seeded.locationIds[0],
                stocked_quantity: 2,
              },
              {
                inventory_item_id: item("SKU-D"),
                location_id: seeded.locationIds[0],
                stocked_quantity: 10,
              },
            ],
          },
          { headers: owner, ...ok },
        );
        expect(levels.status).toBeLessThan(300);
      });

      const get = (query: string, headers = owner) =>
        api.get(`/admin/products-overview${query}`, { headers, ...ok });
      const titles = (res: { data: { products: { title: string }[] } }) =>
        res.data.products.map((p) => p.title);

      it("counts per tab match the catalogue; each tab lists its products by name", async () => {
        const all = await get("");
        expect(all.status).toBe(200);
        // The server time for the "under 1 s" check (issue 1076), readable in the browser.
        expect(all.headers["server-timing"]).toMatch(/^overview;dur=\d+;desc="(cached|read)"$/);
        expect(all.data).toMatchObject({ count: 4, offset: 0, limit: 50, stock: true });
        expect(all.data.counts).toEqual({
          all: 4,
          published: 3,
          draft: 1,
          in_stock: 2,
          low_stock: 1,
          out_of_stock: 1,
          stock_not_counted: 1,
          no_price: 0,
          no_category: 4,
          missing_seo: 1,
          missing_content: 1,
          unique_content: 0,
          distributor_copy: 3,
          needs_photo: 1,
          noindex: 1,
          needs_check: 0,
          possible_duplicates: 0,
        });
        expect(titles(all)).toEqual([
          "Alpha camera",
          "Bravo camera",
          "Charlie recorder",
          "Delta recorder",
        ]);
        expect(all.data.products[0]).toMatchObject({ skus: ["SKU-A"], stock_state: "in" });

        const expected: Record<string, string[]> = {
          draft: ["Bravo camera"],
          in_stock: ["Alpha camera", "Delta recorder"],
          out_of_stock: ["Bravo camera"],
          low_stock: ["Charlie recorder"],
          missing_seo: ["Charlie recorder"],
          missing_content: ["Delta recorder"],
          needs_photo: ["Delta recorder"],
          noindex: ["Delta recorder"],
        };
        for (const [tab, list] of Object.entries(expected)) {
          const res = await get(`?tab=${tab}`);
          expect([tab, titles(res)]).toEqual([tab, list]);
          expect(res.data.count).toBe(all.data.counts[tab]);
        }
        const low = (await get("?tab=low_stock")).data.products[0];
        expect(low).toMatchObject({ stock_state: "low", low_stock_qty: 2 });
      });

      it("content status: a product is distributor copy until staff mark it unique; filter and counts follow (issue 303)", async () => {
        const all = await get("");
        const status = (res: typeof all) =>
          Object.fromEntries(
            (res.data.products as { title: string; content_status: string }[]).map((p) => [
              p.title,
              p.content_status,
            ]),
          );
        expect(status(all)).toEqual({
          "Alpha camera": "distributor_copy",
          "Bravo camera": "distributor_copy",
          "Charlie recorder": "distributor_copy",
          "Delta recorder": "missing",
        });
        const copies = await get("?tab=distributor_copy");
        expect(titles(copies)).toEqual(["Alpha camera", "Bravo camera", "Charlie recorder"]);
        expect(copies.data.count).toBe(3);

        // A Writer marks one as the shop's own text through the content route.
        const alpha = all.data.products[0].id;
        const marked = await api.post(
          `/admin/products/${alpha}/content`,
          { content_status: "unique" },
          { headers: writer, ...ok },
        );
        expect(marked.status).toBe(200);
        const after = await get("?tab=distributor_copy", writer);
        expect(titles(after)).toEqual(["Bravo camera", "Charlie recorder"]);
        expect(after.data.counts).toMatchObject({
          unique_content: 1,
          distributor_copy: 2,
          missing_content: 1,
        });
        expect(titles(await get("?tab=unique_content"))).toEqual(["Alpha camera"]);
        expect(titles(await get("?tab=published&also=distributor_copy"))).toEqual([
          "Charlie recorder",
        ]);
        // The mark alone does not make a product without a description unique.
        const delta = all.data.products[3].id;
        await api.post(
          `/admin/products/${delta}/content`,
          { content_status: "unique" },
          { headers: owner, ...ok },
        );
        expect(status(await get("?q=delta"))).toEqual({ "Delta recorder": "missing" });
      });

      it("filters work together with search and paging", async () => {
        const search = await get("?q=RECORDER");
        expect(titles(search)).toEqual(["Charlie recorder", "Delta recorder"]);
        expect(search.data.counts).toMatchObject({ all: 2, draft: 0, low_stock: 1, noindex: 1 });
        expect(titles(await get("?q=recorder&tab=noindex"))).toEqual(["Delta recorder"]);
        expect(titles(await get("?q=sku-b"))).toEqual(["Bravo camera"]);

        // One product by its id (issue 2370), with the same flags.
        const [delta] = (await get("?q=delta")).data.products;
        const one = await get(`?id=${delta.id}&limit=1`);
        expect([one.data.count, one.data.products]).toEqual([1, [delta]]);
        expect((await get("?id=prod_none")).data.count).toBe(0);

        const page = await get("?limit=2&offset=2");
        expect(titles(page)).toEqual(["Charlie recorder", "Delta recorder"]);
        expect(page.data.count).toBe(4);

        // Extra filters narrow the tab and every count.
        const combined = await get("?tab=noindex&also=missing_content,needs_photo&q=recorder");
        expect(titles(combined)).toEqual(["Delta recorder"]);
        expect((await get("?also=nonsense")).status).toBe(400);
        expect((await get("?tab=noindex&also=draft,published")).data.count).toBe(0);

        expect((await get("?tab=nonsense")).status).toBe(400);
        expect((await get("?limit=1000")).status).toBe(400);
      });

      // Issue 1076: the rows are kept while their tables are unchanged, and read again after any
      // change, whichever route made it.
      it("reuses the rows until a product or its stock changes, then shows the change", async () => {
        const timing = (res: { headers: Record<string, string> }) =>
          /desc="(\w+)"/.exec(res.headers["server-timing"] ?? "")?.[1];
        await get("");
        const warm = await get("?tab=missing_seo");
        expect(timing(warm)).toBe("cached");
        expect(titles(warm)).toEqual(["Charlie recorder"]);

        // A product edit (metadata through the core route).
        const charlie = (await get("?q=charlie")).data.products[0];
        const edit = await api.post(
          `/admin/products/${charlie.id}`,
          { metadata: { seo_description: "Now written." } },
          { headers: owner, ...ok },
        );
        expect(edit.status).toBe(200);
        const after = await get("?tab=missing_seo");
        expect(timing(after)).toBe("read");
        expect(titles(after)).toEqual([]);
        expect(after.data.counts.missing_seo).toBe(0);

        // A stock change: Charlie goes from 2 (low) to 0 (out).
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product_variant",
            fields: [
              "inventory_items.inventory_item_id",
              "inventory_items.inventory.location_levels.location_id",
            ],
            filters: { sku: "SKU-C" },
          });
        const link = (
          data as {
            inventory_items: {
              inventory_item_id: string;
              inventory: { location_levels: { location_id: string }[] };
            }[];
          }[]
        )[0]!.inventory_items[0]!;
        const level = await api.post(
          `/admin/inventory-items/${link.inventory_item_id}/location-levels/${link.inventory.location_levels[0]!.location_id}`,
          { stocked_quantity: 0 },
          { headers: owner, ...ok },
        );
        expect(level.status).toBe(200);
        const out = await get("?tab=out_of_stock");
        expect(timing(out)).toBe("read");
        expect(titles(out)).toEqual(["Bravo camera", "Charlie recorder"]);
        expect(out.data.counts).toMatchObject({ low_stock: 0, out_of_stock: 2 });
        expect(timing(await get("?tab=out_of_stock"))).toBe("cached");
      });

      // Issue 2139: what is easily forgotten on a product made by hand.
      it("no price, no category, stock not counted: listed, and gone once they are filled in", async () => {
        const post = async (path: string, body: object) => {
          const res = await api.post(path, body, { headers: owner, ...ok });
          expect([path, res.status]).toEqual([path, 200]);
          return res.data;
        };
        const variantsOf = async (sku: string) => {
          const [p] = (await get(`?q=${sku}`)).data.products;
          const { data } = await api.get(`/admin/products/${p.id}?fields=variants.id`, {
            headers: owner,
          });
          return { product: p.id as string, variant: data.product.variants[0].id as string };
        };
        expect(titles(await get("?tab=stock_not_counted"))).toEqual(["Alpha camera"]);
        // Published products first.
        expect(titles(await get("?tab=no_category"))).toEqual([
          "Alpha camera",
          "Charlie recorder",
          "Delta recorder",
          "Bravo camera",
        ]);

        const alpha = await variantsOf("SKU-A");
        const charlie = await variantsOf("SKU-C");
        const { product_category } = await post("/admin/product-categories", { name: "Cameras" });
        await post(`/admin/product-categories/${product_category.id}/products`, {
          add: [alpha.product],
        });
        await post(`/admin/products/${alpha.product}/variants/${alpha.variant}`, {
          manage_inventory: true,
        });
        await post(`/admin/products/${charlie.product}/variants/${charlie.variant}`, {
          prices: [],
        });
        expect((await get("?tab=stock_not_counted")).data.count).toBe(0);
        expect(titles(await get("?tab=no_category&also=published"))).toEqual([
          "Charlie recorder",
          "Delta recorder",
        ]);
        const unpriced = await get("?tab=no_price", writer);
        expect(titles(unpriced)).toEqual(["Charlie recorder"]);
        expect(unpriced.data.products[0]).toMatchObject({ no_price: true, no_category: true });

        // Out of the category again: only the link between the two goes.
        await post(`/admin/product-categories/${product_category.id}/products`, {
          remove: [alpha.product],
        });
        expect((await get("?tab=no_category")).data.count).toBe(4);
        // Issue 2329: the flag follows the price shown. Only the region price: customers pay it.
        await post(`/admin/products/${charlie.product}/variants/${charlie.variant}`, {
          prices: [{ currency_code: "bdt", amount: 4100, rules: { region_id: seeded.regionId } }],
        });
        expect((await get("?tab=no_price")).data.count).toBe(0);
        expect((await get("?q=SKU-C")).data.products[0]).toMatchObject({
          price: 4100,
          no_price: false,
        });
        // Only a quantity price: nothing for one unit.
        await post(`/admin/products/${charlie.product}/variants/${charlie.variant}`, {
          prices: [{ currency_code: "bdt", amount: 3000, min_quantity: 5 }],
        });
        expect(titles(await get("?tab=no_price"))).toEqual(["Charlie recorder"]);
        // Staff decided on it: call for price is not a forgotten price.
        await post(`/admin/variants/${charlie.variant}/pricing`, {
          card_amount: null,
          call_for_price: true,
        });
        expect((await get("?tab=no_price")).data.count).toBe(0);
      });

      it("brand and category filters, with or without sub-categories (issue 2302)", async () => {
        const post = async (path: string, body: object, status = 200) => {
          const res = await api.post(path, body, { headers: owner, ...ok });
          expect([path, res.status]).toEqual([path, status]);
          return res.data;
        };
        const idOf = async (sku: string) => (await get(`?q=${sku}`)).data.products[0].id as string;
        const x = await idOf("SKU-A");
        const y = await idOf("SKU-C");
        const { brand } = await post("/admin/brands", { name: "Overview brand" }, 201);
        const parent = (await post("/admin/product-categories", { name: "Parent" }))
          .product_category.id as string;
        const child = (
          await post("/admin/product-categories", { name: "Child", parent_category_id: parent })
        ).product_category.id as string;
        await post(`/admin/product-categories/${child}/products`, { add: [x] });
        await post(`/admin/product-categories/${parent}/products`, { add: [y] });
        await post(`/admin/products/${x}`, { additional_data: { brand_id: brand.id } });

        expect(titles(await get(`?category=${parent}`))).toEqual([
          "Alpha camera",
          "Charlie recorder",
        ]);
        expect(titles(await get(`?category=${parent}&subcats=no`))).toEqual(["Charlie recorder"]);
        expect(titles(await get(`?category=${child}`))).toEqual(["Alpha camera"]);
        const branded = await get(`?brand=${brand.id}`);
        expect(titles(branded)).toEqual(["Alpha camera"]);
        expect(branded.data.counts.all).toBe(1);
        // The row names its brand (issue 2339), and a renamed brand shows at once.
        expect(branded.data.products[0]).toMatchObject({
          brand_id: brand.id,
          brand_name: "Overview brand",
        });
        await post(`/admin/brands/${brand.id}`, { name: "Renamed brand" });
        expect((await get(`?brand=${brand.id}`)).data.products[0].brand_name).toBe("Renamed brand");
        expect((await get(`?q=SKU-C`)).data.products[0].brand_name).toBeNull();
        expect((await get(`?brand=${encodeURIComponent("x'y")}`)).status).toBe(400);

        // The brand link is in the cache fingerprint: taking the brand off shows at once.
        await post(`/admin/products/${x}`, { additional_data: { brand_id: null } });
        expect(titles(await get(`?brand=${brand.id}`))).toEqual([]);
      });

      it("rows carry the cash price and stock per location; stripped for a role without the rights (issue 2312)", async () => {
        const container = getContainer();
        // A location the shop does not sell from: listed, not counted.
        const [store] = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations([{ name: "Back store" }]);
        // Customers pay the region price when there is one (issue 2329), never a quantity price.
        const echoPrices = [
          { currency_code: "bdt", amount: 5000 },
          { currency_code: "bdt", amount: 4000, rules: { region_id: seeded.regionId } },
          { currency_code: "bdt", amount: 3500, min_quantity: 5 },
        ];
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Echo kit",
                handle: "echo-kit",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Size", values: ["4", "8"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "4",
                    sku: "SKU-E4",
                    options: { Size: "4" },
                    prices: echoPrices,
                  },
                  {
                    title: "8",
                    sku: "SKU-E8",
                    options: { Size: "8" },
                    prices: [{ currency_code: "bdt", amount: 6000 }],
                  },
                ],
              },
            ],
          },
        });
        const variants = (result[0] as { variants: { id: string; sku: string }[] }).variants;
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["sku", "inventory_items.inventory_item_id"],
          filters: { sku: ["SKU-D", "SKU-E4", "SKU-E8"] },
        });
        const item = (sku: string) =>
          (data as { sku: string; inventory_items: { inventory_item_id: string }[] }[]).find(
            (v) => v.sku === sku,
          )!.inventory_items[0]!.inventory_item_id;
        const [shop] = seeded.locationIds;
        const levels = await api.post(
          "/admin/inventory-items/location-levels/batch",
          {
            create: [
              { inventory_item_id: item("SKU-D"), location_id: store!.id, stocked_quantity: 31 },
              { inventory_item_id: item("SKU-E4"), location_id: shop, stocked_quantity: 3 },
              { inventory_item_id: item("SKU-E8"), location_id: shop, stocked_quantity: 4 },
            ],
          },
          { headers: owner, ...ok },
        );
        expect(levels.status).toBeLessThan(300);
        // Charlie goes to call for price.
        const charlie = (await get("?q=SKU-C")).data.products[0];
        const { data: c } = await api.get(`/admin/products/${charlie.id}?fields=variants.id`, {
          headers: owner,
        });
        const asked = await api.post(
          `/admin/variants/${c.product.variants[0].id}/pricing`,
          { card_amount: null, call_for_price: true },
          { headers: owner, ...ok },
        );
        expect(asked.status).toBe(200);

        const all = await get("");
        expect(all.data.prices).toBe(true);
        const row = (title: string) =>
          (all.data.products as { title: string }[]).find((p) => p.title === title);
        const { name: shopName } = await container
          .resolve(Modules.STOCK_LOCATION)
          .retrieveStockLocation(shop!);
        // One variant, stock not counted.
        expect(row("Alpha camera")).toMatchObject({
          price: 3000,
          price_varies: false,
          call_for_price: false,
          stock_total: null,
          stock_by_location: null,
        });
        // No level anywhere.
        expect(row("Bravo camera")).toMatchObject({ stock_total: 0, stock_by_location: [] });
        expect(row("Charlie recorder")).toMatchObject({
          price: null,
          call_for_price: true,
          stock_total: 2,
          stock_by_location: [{ location_id: shop, name: shopName, units: 2, sells: true }],
        });
        expect(row("Delta recorder")).toMatchObject({
          price: 3000,
          stock_total: 10,
          stock_by_location: [
            { location_id: store!.id, name: "Back store", units: 31, sells: false },
            { location_id: shop, name: shopName, units: 10, sells: true },
          ],
        });
        // Several variants: the lowest price customers pay (E4's region price), not a quantity price.
        expect(row("Echo kit")).toMatchObject({
          price: 4000,
          price_varies: true,
          call_for_price: false,
          stock_total: 7,
          stock_by_location: [{ location_id: shop, name: shopName, units: 7, sells: true }],
        });
        expect(variants).toHaveLength(2);
        // Variants only when asked for (issue 2329).
        for (const p of all.data.products) expect(p).not.toHaveProperty("variants");
        const withVariants = await get("?variants=true");
        expect(withVariants.status).toBe(200);
        // In Medusa's variant order (variant_rank); here both ranks are the same, so by SKU.
        const variantsOf = (title: string) =>
          (withVariants.data.products as { title: string; variants: { sku: string }[] }[])
            .find((p) => p.title === title)!
            .variants.sort((a, b) => a.sku.localeCompare(b.sku));
        // The Owner has cost.view: the cost fields too (issue 2385); no cost saved here.
        const noCost = { cost_amount: null, margin_pct: null, min_margin_pct: 0 };
        const unchanged = { card_amount: null, price_updated_at: null };
        expect(variantsOf("Echo kit")).toEqual([
          {
            id: expect.any(String),
            title: "4",
            sku: "SKU-E4",
            paid: 4000,
            call_for_price: false,
            shop_amount: 5000,
            region_amount: 4000,
            ...unchanged,
            ...noCost,
          },
          {
            id: expect.any(String),
            title: "8",
            sku: "SKU-E8",
            paid: 6000,
            call_for_price: false,
            shop_amount: 6000,
            region_amount: null,
            ...unchanged,
            ...noCost,
          },
        ]);
        expect(variantsOf("Charlie recorder")).toEqual([
          {
            id: expect.any(String),
            title: "Default",
            sku: "SKU-C",
            paid: null,
            call_for_price: true,
            shop_amount: null,
            region_amount: null,
            card_amount: null,
            price_updated_at: expect.any(String),
            ...noCost,
          },
        ]);
        // Paging stays by product.
        const paged = await get("?variants=true&limit=2&offset=1");
        expect(titles(paged)).toEqual(["Bravo camera", "Charlie recorder"]);
        expect(paged.data.count).toBe(5);

        // Writer: catalogue.view only. Neither prices nor stock leave the server.
        expect((await get("?variants=true", writer)).status).toBe(403);
        const bare = await get("", writer);
        expect(bare.status).toBe(200);
        expect(bare.data).toMatchObject({ prices: false, stock: false, count: 5 });
        for (const p of bare.data.products) {
          for (const f of [
            "price",
            "price_varies",
            "call_for_price",
            "variants",
            "stock_state",
            "stock_total",
            "stock_by_location",
          ]) {
            expect(p).not.toHaveProperty(f);
          }
        }
        // The filters of issue 2302 still answer with the price.
        const { brand } = (
          await api.post("/admin/brands", { name: "Echo brand" }, { headers: owner, ...ok })
        ).data;
        await api.post(
          `/admin/products/${result[0]!.id}`,
          { additional_data: { brand_id: brand.id } },
          { headers: owner, ...ok },
        );
        const branded = await get(`?brand=${brand.id}`);
        expect(titles(branded)).toEqual(["Echo kit"]);
        expect(branded.data.products[0]).toMatchObject({ price: 4000, stock_total: 7 });

        // The region price is a price with a rule: a change to the rule alone shows at once (the
        // cache fingerprint reads price_rule). Without its rule E4 has no region price any more.
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const { rows: ruled } = (await pg.raw(
          `select r.id from price_rule r join price p on p.id = r.price_id
            where r.attribute = 'region_id' and p.amount = 4000 and r.deleted_at is null`,
        )) as { rows: { id: string }[] };
        expect(ruled).toHaveLength(1);
        await pg.raw(`update price_rule set deleted_at = now() where id = ?`, [ruled[0]!.id]);
        expect((await get(`?brand=${brand.id}`)).data.products[0]).toMatchObject({
          price: 5000,
          price_varies: true,
        });
      });

      it("a role without stock.view gets no stock states and no stock tabs", async () => {
        const res = await get("", writer);
        expect(res.status).toBe(200);
        expect(res.data.stock).toBe(false);
        expect(res.data.counts).not.toHaveProperty("low_stock");
        expect(res.data.counts).not.toHaveProperty("out_of_stock");
        expect(res.data.counts).toMatchObject({ all: 4, missing_seo: 1 });
        for (const p of res.data.products) expect(p).not.toHaveProperty("stock_state");
        expect((await get("?tab=low_stock", writer)).status).toBe(403);
        expect((await get("?also=out_of_stock", writer)).status).toBe(403);

        const none = (await staffUser(getContainer())).headers;
        expect((await get("", none)).status).toBe(403);
      });

      it("variants=true: each variant's prices as GET /admin/variants/:id/pricing answers them (issue 2385)", async () => {
        const container = getContainer();
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "custom_prices_2385",
          name: { en: "p", bn: "p" },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        for (const permission_key of ["catalogue.view", "prices.view"]) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key });
        }
        const pricesOnly = (await staffUser(container, "custom_prices_2385")).headers;
        // A region price is a price with a rule (as echoPrices above).
        const f8Prices = [
          { currency_code: "bdt", amount: 5000 },
          { currency_code: "bdt", amount: 4800, rules: { region_id: seeded.regionId } },
        ];
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Foxtrot switch",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Ports", values: ["8", "16"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "8",
                    sku: "SKU-F8",
                    options: { Ports: "8" },
                    prices: f8Prices,
                  },
                  {
                    title: "16",
                    sku: "SKU-F16",
                    options: { Ports: "16" },
                    prices: [{ currency_code: "bdt", amount: 9000 }],
                  },
                ],
              },
            ],
          },
        });
        const [f8, f16] = ["SKU-F8", "SKU-F16"].map(
          (sku) => result[0]!.variants.find((v) => v.sku === sku)!.id,
        );
        // A card price on F8, costs on both, a minimum margin for the shop.
        expect(
          (
            await api.post(
              `/admin/variants/${f8}/pricing`,
              { card_amount: 5200, call_for_price: false },
              { headers: owner, ...ok },
            )
          ).status,
        ).toBe(200);
        const extras = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        await extras.createVariantCosts([
          { variant_id: f8!, cost_amount: 4000, source: "manual" },
          { variant_id: f16!, cost_amount: 7000, source: "manual" },
        ]);
        await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .createShopSettings({ key: "pricing", value: { min_margin_pct: 10 } });

        for (const headers of [owner, pricesOnly]) {
          const res = await get("?variants=true&q=Foxtrot", headers);
          expect(res.status).toBe(200);
          const listed = res.data.products[0].variants as Record<string, unknown>[];
          expect(listed).toHaveLength(2);
          for (const v of listed) {
            const { pricing } = (
              await api.get(`/admin/variants/${v.id}/pricing`, { headers, ...ok })
            ).data;
            // Every field of the pricing answer, with the same value; `amount` is `paid`. Only
            // `special_prices` is left out: just the product screen asks for it (issue 2450).
            const { variant_id, amount, special_prices, ...same } = pricing as Record<
              string,
              unknown
            >;
            expect(variant_id).toBe(v.id);
            expect(special_prices).toBe(0);
            expect(v).not.toHaveProperty("special_prices");
            expect(v).toMatchObject({ ...same, paid: amount });
          }
        }
        const owned = (await get("?variants=true&q=Foxtrot")).data.products[0].variants;
        expect(owned.find((v: { id: string }) => v.id === f8)).toMatchObject({
          paid: 4800,
          shop_amount: 5000,
          region_amount: 4800,
          card_amount: 5200,
          price_updated_at: expect.any(String),
          cost_amount: 4000,
          margin_pct: 16.7,
          min_margin_pct: 10,
        });
        const seen = await get("?variants=true&q=Foxtrot", pricesOnly);
        expect(seen.data.products[0].variants).toHaveLength(2);
        expect(JSON.stringify(seen.data)).not.toMatch(/cost|margin/);
        expect((await get("?variants=true&q=Foxtrot", writer)).status).toBe(403);
        // Validation: `variants` takes true or false only.
        expect((await get("?variants=yes")).status).toBe(400);
      });

      it("stock.view without prices.view, and the reverse: each gets only its own fields (issue 2329)", async () => {
        const container = getContainer();
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const roleWith = async (key: string, permissions: string[]) => {
          const role = await rbac.createRoles({
            key,
            name: { en: key, bn: key },
            description: { en: "", bn: "" },
            base_role_key: "support_readonly",
          });
          for (const permission_key of permissions) {
            await rbac.createRolePermissions({ role_id: role.id, permission_key });
          }
          return (await staffUser(container, key)).headers;
        };
        const stockOnly = await roleWith("custom_stock", ["catalogue.view", "stock.view"]);
        const pricesOnly = await roleWith("custom_prices", ["catalogue.view", "prices.view"]);

        const s = await get("", stockOnly);
        expect(s.status).toBe(200);
        expect(s.data).toMatchObject({ stock: true, prices: false });
        expect(s.data.counts).toHaveProperty("in_stock", 2);
        for (const p of s.data.products) {
          expect(p).toHaveProperty("stock_state");
          for (const f of ["price", "price_varies", "call_for_price", "variants"]) {
            expect(p).not.toHaveProperty(f);
          }
        }
        expect((await get("?tab=in_stock", stockOnly)).status).toBe(200);
        expect((await get("?variants=true", stockOnly)).status).toBe(403);

        const p = await get("?variants=true", pricesOnly);
        expect(p.status).toBe(200);
        // No cost.view: no cost, margin or minimum margin (issue 2385).
        expect(JSON.stringify(p.data)).not.toMatch(/cost|margin/);
        expect(p.data).toMatchObject({ stock: false, prices: true });
        expect(p.data.counts).not.toHaveProperty("in_stock");
        for (const row of p.data.products) {
          expect(row).toMatchObject({
            price: 3000,
            variants: [expect.objectContaining({ paid: 3000 })],
          });
          for (const f of ["stock_state", "stock_total", "stock_by_location"]) {
            expect(row).not.toHaveProperty(f);
          }
        }
        expect((await get("?tab=in_stock", pricesOnly)).status).toBe(403);
      });
    });
  },
});
