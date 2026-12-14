import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /admin/products-overview (issue 306)", () => {
      let owner: Record<string, string>;
      let writer: Record<string, string>;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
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
        expect(all.headers["server-timing"]).toMatch(/^overview;dur=\d+$/);
        expect(all.data).toMatchObject({ count: 4, offset: 0, limit: 50, stock: true });
        expect(all.data.counts).toEqual({
          all: 4,
          published: 3,
          draft: 1,
          low_stock: 1,
          out_of_stock: 1,
          missing_seo: 1,
          missing_content: 1,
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

      it("filters work together with search and paging", async () => {
        const search = await get("?q=RECORDER");
        expect(titles(search)).toEqual(["Charlie recorder", "Delta recorder"]);
        expect(search.data.counts).toMatchObject({ all: 2, draft: 0, low_stock: 1, noindex: 1 });
        expect(titles(await get("?q=recorder&tab=noindex"))).toEqual(["Delta recorder"]);
        expect(titles(await get("?q=sku-b"))).toEqual(["Bravo camera"]);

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
    });
  },
});
