import { readFileSync } from "node:fs";
import path from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { batchProductsWorkflow, createShippingOptionsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import { shippingProfileLinks } from "../../src/lib/shop-shipping-profile";
import shippingProfileRepair from "../../src/scripts/shipping-profile-repair";
import { REDIRECT_MODULE } from "../../src/modules/redirect";
import type RedirectModuleService from "../../src/modules/redirect/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 1866: a product without the shop's shipping profile cannot be ordered, nor can anything
// else in its cart. Test data only (example.test addresses).
const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const REFUSED = "The cart items require shipping profiles that are not satisfied";
const COD = { option: DELIVERY_DHAKA, provider: COD_PROVIDER };
const PICKUP = { option: STORE_PICKUP, provider: SHOWROOM_PROVIDER };
/** The query staff paste, from the runbook itself. */
const SQL = /```sql\n([\s\S]+?);\n```/.exec(
  readFileSync(
    path.resolve(__dirname, "../../../../docs/runbooks/products-without-shipping-profile.md"),
    "utf8",
  ),
)![1]!;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("shipping profile of every product (issue 1866)", () => {
      let seeded: Awaited<ReturnType<typeof seedStore>>;
      let owner: object;
      let shopProfile: string;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        shopProfile = profile!.id;
      });

      const admin = (url: string, body: object) => api.post(url, body, { headers: owner, ...ok });

      /** What the admin's product form sends (normalizeProductFormValues in the dashboard). */
      const form = (handle: string, extra: object = {}, tracked = true) => ({
        status: "published" as const,
        is_giftcard: false,
        sales_channels: [{ id: seeded.salesChannelId }],
        images: [],
        categories: [],
        handle,
        title: `By hand ${handle}`,
        discountable: true,
        options: [
          { title: "Default option", values: ["Default option value"], is_exclusive: true },
        ],
        variants: [
          {
            title: "Default variant",
            options: { "Default option": "Default option value" },
            manage_inventory: tracked,
            allow_backorder: false,
            variant_rank: 0,
            inventory_items: [],
            prices: [{ currency_code: "bdt", amount: 2500 }],
          },
        ],
        ...extra,
      });

      type Found = {
        id: string;
        shipping_profile?: { id: string } | null;
        variants: { id: string; inventory_items?: { inventory_item_id: string }[] }[];
      };
      const find = async (handle: string) => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product",
            fields: [
              "id",
              "shipping_profile.id",
              "variants.id",
              "variants.inventory_items.inventory_item_id",
            ],
            filters: { handle },
          });
        return data[0] as Found | undefined;
      };
      const profileOf = async (handle: string) =>
        (await find(handle))?.shipping_profile?.id ?? null;

      /** A product as the admin makes it, with stock. */
      const create = async (handle: string, extra: object = {}, tracked = true) => {
        const res = await admin("/admin/products", form(handle, extra, tracked));
        expect([res.status, res.data.message]).toEqual([200, undefined]);
        const product = (await find(handle))!;
        const item = product.variants[0]!.inventory_items?.[0]?.inventory_item_id;
        if (item) {
          const level = await admin(`/admin/inventory-items/${item}/location-levels`, {
            location_id: seeded.locationIds[0],
            stocked_quantity: 20,
          });
          expect(level.status).toBe(200);
        }
        return product;
      };
      /** As it was before the fix. */
      const createWithout = async (handle: string, tracked = true) => {
        const product = await create(handle, {}, tracked);
        await getContainer()
          .resolve(ContainerRegistrationKeys.LINK)
          .dismiss(shippingProfileLinks([product.id], shopProfile));
        expect(await profileOf(handle)).toBeNull();
        return product;
      };

      const newProfile = async (name: string) =>
        (
          await getContainer()
            .resolve(Modules.FULFILLMENT)
            .createShippingProfiles([{ name, type: name.toLowerCase() }])
        )[0]!.id;
      /** One more option next to the shop's own ones. */
      const addOption = async (shipping_profile_id: string, rules?: object[]) => {
        const fulfillment = getContainer().resolve(Modules.FULFILLMENT);
        const [option] = await fulfillment.listShippingOptions({}, { relations: ["type"] });
        const input = {
          name: "Truck",
          price_type: "flat",
          provider_id: option!.provider_id,
          service_zone_id: option!.service_zone_id,
          shipping_profile_id,
          type: { label: "Truck", description: "Truck", code: "truck" },
          prices: [{ currency_code: "bdt", amount: 300 }],
          ...(rules && { rules }),
        };
        const { result } = await createShippingOptionsWorkflow(getContainer()).run({
          input: [input] as never,
        });
        return result[0]!;
      };
      const setProfile = (id: string, shipping_profile_id: string | null) =>
        admin(`/admin/products/${id}`, { shipping_profile_id });
      const csvImport = async (rows: string[]) => {
        const csv = [
          "Product Id,Product Handle,Product Title,Product Status,Shipping Profile Id,Variant Title,Variant Manage Inventory,Variant Price BDT,Variant Option 1 Name,Variant Option 1 Value",
          ...rows,
        ].join("\n");
        const file = await getContainer().resolve(Modules.FILE).createFiles({
          filename: "products.csv",
          mimeType: "text/csv",
          content: csv,
          access: "private",
        });
        const upload = await admin("/admin/products/imports", {
          file_key: file.id,
          originalname: "products.csv",
          extension: "csv",
          size: csv.length,
          mime_type: "text/csv",
        });
        expect(upload.status).toBe(202);
        await admin(`/admin/products/imports/${upload.data.transaction_id}/confirm`, {});
      };
      const until = async (done: () => Promise<boolean>) => {
        for (let i = 0; i < 100 && !(await done()); i++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      };

      const store = (url: string, body: object) =>
        api.post(url, body, {
          headers: { "x-publishable-api-key": seeded.publishableKey },
          ...ok,
        });
      /** A cart ready for "Place order"; the answer of that button is `press()`. */
      const checkout = async (products: Found[], { option, provider } = COD) => {
        const { cart } = (
          await store("/store/carts", {
            region_id: seeded.regionId,
            email: "buyer@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Buyer",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: products.map((p) => ({ variant_id: p.variants[0]!.id, quantity: 1 })),
          })
        ).data;
        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        await store(`/store/carts/${cart.id}/shipping-methods`, {
          option_id: options.find((o) => o.type.code === option)!.id,
        });
        const { payment_collection } = (
          await store("/store/payment-collections", { cart_id: cart.id })
        ).data;
        await store(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
          provider_id: provider,
        });
        return async () => {
          const { data } = await store(`/store/carts/${cart.id}/complete`, {});
          return data.type === "order"
            ? {
                order: data.order as {
                  id: string;
                  items: { id: string; requires_shipping: boolean }[];
                },
              }
            : { refused: (data.error?.message ?? data.message) as string };
        };
      };

      /** Runs the repair script and returns the lines it logged. */
      const repair = async (...args: string[]) => {
        const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
        const info = jest.spyOn(logger, "info");
        try {
          await shippingProfileRepair({ container: getContainer(), args });
          return info.mock.calls.map(([line]) => String(line));
        } finally {
          info.mockRestore();
        }
      };
      const listed = async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const { rows } = await pg.raw(SQL);
        return [Number(rows[0].products), rows[0].handles];
      };

      it("set by the admin form, batch and CSV import; one that was chosen stays", async () => {
        const chosen = { shipping_profile_id: shopProfile };
        await create("by-form");
        await create("by-form-chosen", chosen);
        const batch = await admin("/admin/products/batch", {
          create: [form("by-batch"), form("by-batch-chosen", chosen)],
        });
        expect(batch.status).toBe(200);
        await csvImport([
          ",by-csv,By CSV,published,,One,TRUE,2500,Size,One",
          `,by-csv-chosen,By CSV chosen,published,${shopProfile},One,TRUE,2500,Size,One`,
        ]);
        await until(async () => !!(await profileOf("by-csv")));

        for (const way of ["by-form", "by-batch", "by-csv"]) {
          expect([way, await profileOf(way)]).toEqual([way, shopProfile]);
          expect([way, await profileOf(`${way}-chosen`)]).toEqual([way, shopProfile]);
        }
        expect(await listed()).toEqual([0, null]);
      });

      it.each([
        ["cash on delivery", COD],
        ["pickup", PICKUP],
      ])("%s: a product made by hand is ordered, alone and with another", async (_way, way) => {
        const byHand = await create("by-hand");
        const chosen = await create("chosen", { shipping_profile_id: shopProfile });
        const untracked = await create("untracked", {}, false);
        for (const products of [[byHand], [untracked], [byHand, chosen, untracked]]) {
          const { order, refused } = await (await checkout(products, way))();
          expect(refused).toBeUndefined();
          expect(order!.items.map((i) => i.requires_shipping)).toEqual(products.map(() => true));
          if (way !== COD) continue;
          const parcel = await admin(`/admin/orders/${order!.id}/fulfillments`, {
            location_id: seeded.locationIds[0],
            items: order!.items.map((i) => ({ id: i.id, quantity: 1 })),
          });
          expect([parcel.status, parcel.data.message]).toEqual([200, undefined]);
        }
      });

      it("repair: a dry run writes nothing, then only the missing links; open carts work again", async () => {
        const [heavy] = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .createShippingProfiles([{ name: "Heavy", type: "heavy" }]);
        const good = await create("good");
        // Chosen before issue 1876: no delivery option uses it.
        const chosen = await create("chosen");
        const link = getContainer().resolve(ContainerRegistrationKeys.LINK);
        await link.dismiss(shippingProfileLinks([chosen.id], shopProfile));
        await link.create(shippingProfileLinks([chosen.id], heavy!.id));
        const old = await createWithout("old");
        const oldUntracked = await createWithout("old-untracked", false);
        expect(await listed()).toEqual([3, "chosen, old, old-untracked"]);

        const alone = await checkout([old]);
        const mixed = await checkout([old, good], PICKUP);
        const untracked = await checkout([oldUntracked, good]);
        expect((await alone()).refused).toContain(REFUSED);
        expect((await mixed()).refused).toContain(REFUSED);
        const placed = await (await checkout([oldUntracked]))();

        const dry = await repair();
        const unused = [
          'chosen (published): no delivery option uses its shipping profile "Heavy"',
          "1 product has a shipping profile that no delivery option uses. Not changed here: choose another one on the product's page.",
        ];
        expect(dry).toEqual([
          ...unused,
          "[dry run] old (published)",
          "[dry run] old-untracked (published)",
          "[dry run] 2 of 4 products had no shipping profile. Nothing written: run again with apply.",
        ]);
        expect(await listed()).toEqual([3, "chosen, old, old-untracked"]);

        expect(await repair("apply")).toContain(
          "2 of 4 products had no shipping profile; they have the shop's one now.",
        );
        expect(await listed()).toEqual([1, "chosen"]);
        for (const [handle, id] of [
          ["old", shopProfile],
          ["old-untracked", shopProfile],
          ["good", shopProfile],
          ["chosen", heavy!.id],
        ]) {
          expect([handle, await profileOf(handle!)]).toEqual([handle, id]);
        }
        expect(await repair("apply")).toEqual([
          ...unused,
          "0 of 4 products had no shipping profile; they have the shop's one now.",
        ]);

        // Taking the unused one away is the way out.
        expect((await setProfile(chosen.id, null)).status).toBe(200);
        expect(await listed()).toEqual([0, null]);

        // The same carts, "Place order" pressed again.
        for (const press of [alone, mixed, untracked]) {
          expect((await press()).order?.id).toMatch(/^order_/);
        }
        // An order from before stays as it was.
        const [line] = await getContainer()
          .resolve(Modules.ORDER)
          .listOrderLineItems({ id: placed.order!.items[0]!.id });
        expect(line!.requires_shipping).toBe(false);
      });

      it("delivery options with different profiles: never a guess, and no product is left behind", async () => {
        const heavy = await newProfile("Heavy");
        const old = await createWithout("old");
        await addOption(heavy);

        const res = await admin("/admin/products", form("unclear"));
        expect(res.status).toBe(400);
        expect(res.data.message).toContain("choose the shipping profile of the product");
        expect(await find("unclear")).toBeUndefined();
        await expect(repair("apply")).rejects.toThrow("more than one shipping profile");
        expect((await find("old"))!.shipping_profile?.id).toBeUndefined();
        expect(old.id).toMatch(/^prod_/);

        const clear = await create("clear", { shipping_profile_id: heavy });
        expect(await profileOf("clear")).toBe(heavy);
        // Taking it away is a guess too: refused, and the product keeps it.
        const taken = await setProfile(clear.id, null);
        expect(taken.status).toBe(400);
        expect(taken.data.message).toContain("choose the shipping profile of the product");
        expect(await profileOf("clear")).toBe(heavy);
        expect((await setProfile(clear.id, shopProfile)).status).toBe(200);
        expect(await profileOf("clear")).toBe(shopProfile);
      });

      it("taken away on the product's page or in a batch: the shop's one is set again, orders go through", async () => {
        const one = await create("one");
        const other = await create("other");
        const open = await checkout([one, other]);
        const taken = await setProfile(one.id, null);
        expect([taken.status, taken.data.message]).toEqual([200, undefined]);
        const batch = await admin("/admin/products/batch", {
          update: [
            { id: other.id, shipping_profile_id: null },
            { id: one.id, title: "New title" },
          ],
        });
        expect(batch.status).toBe(200);
        for (const handle of ["one", "other"]) {
          expect([handle, await profileOf(handle)]).toEqual([handle, shopProfile]);
        }
        expect((await open()).order?.id).toMatch(/^order_/);
        for (const products of [[one], [one, other]]) {
          expect((await (await checkout(products))()).order?.id).toMatch(/^order_/);
        }
      });

      it("a profile that no delivery option uses is refused on every way, and nothing is written", async () => {
        const heavy = await newProfile("Heavy");
        // A return is no delivery.
        await addOption(heavy, [{ attribute: "is_return", value: "true", operator: "eq" }]);
        const one = await create("one");
        const other = await create("other");
        const wrong = { shipping_profile_id: heavy };
        const answers = {
          page: await admin(`/admin/products/${one.id}`, { ...wrong, title: "Changed" }),
          batch: await admin("/admin/products/batch", {
            create: [form("new-in-batch")],
            update: [
              { id: other.id, title: "Changed" },
              { id: one.id, ...wrong },
            ],
          }),
          form: await admin("/admin/products", form("new", wrong)),
          unknown: await setProfile(one.id, "sp_missing"),
          empty: await setProfile(one.id, ""),
        };
        for (const [way, res] of Object.entries(answers)) {
          expect([way, res.status]).toEqual([way, 400]);
          expect(res.data.message).toContain("No shipping option uses the shipping profile");
        }
        expect(answers.page.data.message).toContain('"Heavy"');
        await csvImport([
          `,by-csv,By CSV,published,,One,TRUE,2500,Size,One`,
          `,by-csv-wrong,By CSV wrong,published,${heavy},One,TRUE,2500,Size,One`,
        ]);
        await new Promise((resolve) => setTimeout(resolve, 3000));
        for (const handle of ["new", "new-in-batch", "by-csv", "by-csv-wrong"]) {
          expect([handle, await find(handle)]).toEqual([handle, undefined]);
        }
        const products = await getContainer()
          .resolve(Modules.PRODUCT)
          .listProducts({ id: [one.id, other.id] });
        expect(products.map((p) => p.title).sort()).toEqual(["By hand one", "By hand other"]);
        for (const handle of ["one", "other"]) {
          expect([handle, await profileOf(handle)]).toEqual([handle, shopProfile]);
        }
        expect((await (await checkout([one, other]))()).order?.id).toMatch(/^order_/);
      });

      it("the last delivery option of a profile that products use cannot go or change", async () => {
        const fulfillment = getContainer().resolve(Modules.FULFILLMENT);
        const heavy = await newProfile("Heavy");
        const truck = await addOption(heavy);
        const del = (url: string) => api.delete(url, { headers: owner, ...ok });
        const option = `/admin/shipping-options/${truck.id}`;

        // Nothing uses the profile: free to change.
        expect((await admin(option, { shipping_profile_id: shopProfile })).status).toBe(200);
        expect((await admin(option, { shipping_profile_id: heavy })).status).toBe(200);

        const big = await create("big", { shipping_profile_id: heavy });
        const before = await fulfillment.listShippingOptions({});
        const [set] = await fulfillment.listFulfillmentSets(
          { service_zones: { shipping_options: { id: truck.id } } } as never,
          { relations: ["service_zones"] },
        );
        const answers = {
          remove: await del(option),
          change: await admin(option, { shipping_profile_id: shopProfile }),
          zone: await del(
            `/admin/fulfillment-sets/${set!.id}/service-zones/${set!.service_zones[0]!.id}`,
          ),
          set: await del(`/admin/fulfillment-sets/${set!.id}`),
          location: await del(`/admin/stock-locations/${seeded.locationIds[0]}`),
        };
        for (const [way, res] of Object.entries(answers)) {
          expect([way, res.status]).toEqual([way, 400]);
          expect(res.data.message).toContain("no shipping option would use the shipping profile");
        }
        expect(answers.remove.data.message).toContain(
          '"Heavy", and orders with products that have it (1)',
        );
        expect((await fulfillment.listShippingOptions({})).length).toBe(before.length);
        // Other edits, one of several options, and a role without the right.
        expect((await admin(option, { name: "Big truck" })).status).toBe(200);
        expect((await admin(option, { shipping_profile_id: heavy })).status).toBe(200);
        const viewer = (await staffUser(getContainer(), "order_manager")).headers;
        expect((await api.delete(option, { headers: viewer, ...ok })).status).toBe(403);
        const spare = await addOption(heavy);
        expect((await del(`/admin/shipping-options/${spare.id}`)).status).toBe(200);

        expect((await setProfile(big.id, shopProfile)).status).toBe(200);
        expect((await del(option)).status).toBe(200);
      });

      it("a redirect that cannot be saved leaves neither the product nor its link", async () => {
        const count = async () => {
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const { rows } = await pg.raw(
            "select count(*)::int as n from product_shipping_profile where deleted_at is null",
          );
          return rows[0].n as number;
        };
        const before = await count();
        const redirects = getContainer().resolve<RedirectModuleService>(REDIRECT_MODULE);
        const broken = jest.spyOn(redirects, "listRedirects").mockRejectedValue(new Error("down"));
        try {
          expect((await admin("/admin/products", form("half"))).status).toBeGreaterThanOrEqual(400);
          expect(broken).toHaveBeenCalled();
        } finally {
          broken.mockRestore();
        }
        expect(await find("half")).toBeUndefined();
        expect(await count()).toBe(before);
      });

      it("a batch that fails later leaves neither the product nor its link", async () => {
        const count = async () => {
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const { rows } = await pg.raw(
            "select count(*)::int as n from product_shipping_profile where deleted_at is null",
          );
          return rows[0].n as number;
        };
        const before = await count();
        const { errors } = await batchProductsWorkflow(getContainer()).run({
          input: {
            create: [form("half")],
            delete: [],
            update: [{ id: "prod_missing", title: "x" }],
          },
          throwOnError: false,
        });
        expect(errors.length).toBeGreaterThan(0);
        expect(await find("half")).toBeUndefined();
        expect(await count()).toBe(before);
      });
    });
  },
});
