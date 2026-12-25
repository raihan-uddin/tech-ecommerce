import { readFileSync } from "node:fs";
import path from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { batchProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import { notePickupProfiles, shippingProfileLinks } from "../../src/lib/shop-shipping-profile";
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
      /** The seeded option with this type code. */
      const seededOption = async (code: string) =>
        (
          await getContainer()
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type", "rules"] })
        ).find((o) => o.type.code === code)!;
      const ON = [
        { attribute: "enabled_in_store", value: "true", operator: "eq" },
        { attribute: "is_return", value: "false", operator: "eq" },
      ];
      const OFF = [{ ...ON[0]!, value: "false" }, ON[1]!];
      /** What Medusa's form sends for a new option next to the one with `code`. */
      const newOption = async (code: string, shipping_profile_id: string, rules = ON) => {
        const like = await seededOption(code);
        return admin("/admin/shipping-options", {
          name: "Truck",
          price_type: "flat",
          provider_id: like.provider_id,
          service_zone_id: like.service_zone_id,
          shipping_profile_id,
          type: { label: "Truck", description: "Truck", code: "truck" },
          prices: [{ currency_code: "bdt", amount: 300 }],
          rules,
        });
      };
      /** Past the admin's check: as it may be in a shop from before. */
      const giveOption = async (code: string, shipping_profile_id: string) =>
        getContainer()
          .resolve(Modules.FULFILLMENT)
          .updateShippingOptions((await seededOption(code)).id, { shipping_profile_id });
      const giveProduct = async (id: string, from: string, to: string) => {
        const link = getContainer().resolve(ContainerRegistrationKeys.LINK);
        await link.dismiss(shippingProfileLinks([id], from));
        await link.create(shippingProfileLinks([id], to));
      };
      const setProfile = (id: string, shipping_profile_id: string | null) =>
        admin(`/admin/products/${id}`, { shipping_profile_id });
      const csvImport = async (rows: string[], more = "") => {
        const csv = [
          "Product Id,Product Handle,Product Title,Product Status,Shipping Profile Id,Variant Title,Variant Manage Inventory,Variant Price BDT,Variant Option 1 Name,Variant Option 1 Value" +
            more,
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
        if (upload.status === 202) {
          await admin(`/admin/products/imports/${upload.data.transaction_id}/confirm`, {});
        }
        return upload;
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
        // Chosen before issue 1876, and a pickup option of that time too.
        const chosen = await create("chosen");
        await giveProduct(chosen.id, shopProfile, heavy!.id);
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
          'chosen (published): has the shipping profile "Heavy"',
          "Orders with the 1 product(s) above are refused: checkout needs another shipping profile. Not changed here: choose the right one on the product's page, or take it away there.",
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

      it("delivery options with different profiles: no product is saved until staff make them the same", async () => {
        const heavy = await newProfile("Heavy");
        const old = await create("old");
        const without = await createWithout("without");
        await giveOption(DELIVERY_OUTSIDE, heavy);

        const answers = {
          form: await admin("/admin/products", form("unclear")),
          batch: await admin("/admin/products/batch", { create: [form("unclear")] }),
          chosen: await admin("/admin/products", form("unclear", { shipping_profile_id: heavy })),
          taken: await setProfile(old.id, null),
        };
        for (const [way, res] of Object.entries(answers)) {
          expect([way, res.status]).toEqual([way, 400]);
          expect(res.data.message).toContain(
            "This was not saved: the shop's delivery options have",
          );
        }
        expect(await find("unclear")).toBeUndefined();
        expect(await profileOf("old")).toBe(shopProfile);
        expect((await admin(`/admin/products/${old.id}`, { title: "Other edit" })).status).toBe(
          200,
        );
        await expect(repair("apply")).rejects.toThrow("different shipping profiles");
        expect(await profileOf("without")).toBeNull();

        // "Edit option", one after the other; the first one the wrong way, and back.
        const change = async (code: string, shipping_profile_id: string) => {
          const res = await admin(`/admin/shipping-options/${(await seededOption(code)).id}`, {
            shipping_profile_id,
            rules: ON,
          });
          expect([code, res.status, res.data.message]).toEqual([code, 200, undefined]);
        };
        await change(DELIVERY_DHAKA, heavy);
        await change(DELIVERY_DHAKA, shopProfile);
        await change(DELIVERY_OUTSIDE, shopProfile);
        const made = await create("clear");
        await repair("apply");
        for (const way of [COD, PICKUP]) {
          const cart = await checkout([old, made, without], way);
          expect((await cart()).order?.id).toMatch(/^order_/);
        }
        expect(await listed()).toEqual([0, null]);
      });

      it("a second profile with its own option: checkout cannot sell it, so no product gets it", async () => {
        const heavy = await newProfile("Heavy");
        const one = await create("one");
        const other = await create("other");
        // An option that checkout does not offer changes nothing for products.
        expect((await newOption(DELIVERY_DHAKA, heavy)).status).toBe(200);
        const made = await create("made");
        expect(await profileOf("made")).toBe(shopProfile);
        const res = await setProfile(one.id, heavy);
        expect(res.status).toBe(400);
        expect(res.data.message).toContain(
          'Choose "Default" as the “Shipping profile” of this product. With "Heavy", our checkout cannot',
        );

        // Why: with the other profile every order is refused, by delivery and by pickup.
        await giveProduct(one.id, shopProfile, heavy);
        expect(await listed()).toEqual([1, "one"]);
        for (const way of [COD, PICKUP]) {
          for (const products of [[one], [one, other]]) {
            expect((await (await checkout(products, way))()).refused).toContain(REFUSED);
          }
        }
        expect((await setProfile(one.id, null)).status).toBe(200);
        for (const way of [COD, PICKUP]) {
          for (const products of [[one], [one, other, made]]) {
            expect((await (await checkout(products, way))()).order?.id).toMatch(/^order_/);
          }
        }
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
          batchNew: await admin("/admin/products/batch", { create: [form("new", wrong)] }),
          form: await admin("/admin/products", form("new", wrong)),
          unknown: await setProfile(one.id, "sp_missing"),
          empty: await setProfile(one.id, ""),
        };
        for (const [way, res] of Object.entries(answers)) {
          expect([way, res.status]).toEqual([way, 400]);
          expect(res.data.message).toContain("our checkout cannot take orders for it");
        }
        // One product: "this product"; several in one go: its name.
        const [en, bn] = answers.batch.data.message.split(" / ");
        expect(en).toContain(
          'Choose "Default" as the “Shipping profile” of "By hand one". With "Heavy"',
        );
        expect(bn).toContain('"By hand one" পণ্যটির “Shipping profile” হিসেবে "Default" বেছে নিন।');
        expect(answers.batchNew.data.message).toContain('of "By hand new"');
        expect(answers.page.data.message).toContain("of this product");
        expect(answers.form.data.message).toContain("এই পণ্যের “Shipping profile” হিসেবে");
        const file = await csvImport([
          `,by-csv,By CSV,published,,One,TRUE,2500,Size,One`,
          `,by-csv-wrong,By CSV wrong,published,${heavy},One,TRUE,2500,Size,One`,
        ]);
        expect([file.status, file.data.problems]).toEqual([
          400,
          [{ kind: "profile", product: "By CSV wrong", profile: "Heavy" }],
        ]);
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

      it("shipping options: a change that would stop orders is refused, on every way", async () => {
        const fulfillment = getContainer().resolve(Modules.FULFILLMENT);
        const heavy = await newProfile("Heavy");
        const url = async (code: string) =>
          `/admin/shipping-options/${(await seededOption(code)).id}`;
        const del = (path: string) => api.delete(path, { headers: owner, ...ok });
        const refused = (
          answers: Record<string, { status: number; data: { message: string } }>,
        ) => {
          for (const [way, res] of Object.entries(answers)) {
            expect([way, res.status]).toEqual([way, 400]);
            expect(res.data.message).toContain(
              'it would stop orders for the products with the shipping profile "Default" (1).',
            );
          }
        };
        const dhaka = await url(DELIVERY_DHAKA);
        const outside = await url(DELIVERY_OUTSIDE);
        const pickup = await url(STORE_PICKUP);

        // No product yet: free to change.
        expect((await admin(dhaka, { shipping_profile_id: heavy })).status).toBe(200);
        expect((await admin(dhaka, { shipping_profile_id: shopProfile })).status).toBe(200);
        const product = await create("product");

        // Another profile, also of a pickup option or on a new one that checkout offers.
        refused({
          delivery: await admin(outside, { shipping_profile_id: heavy }),
          pickup: await admin(pickup, { shipping_profile_id: heavy }),
          newPickup: await newOption(STORE_PICKUP, heavy),
        });
        expect((await newOption(STORE_PICKUP, heavy, OFF)).status).toBe(200);
        expect((await admin(outside, { name: "Outside" })).status).toBe(200);
        const viewer = (await staffUser(getContainer(), "order_manager")).headers;
        expect((await api.delete(outside, { headers: viewer, ...ok })).status).toBe(403);

        // Delivery off one by one: then the shop is pickup only, and pickup decides.
        expect((await admin(outside, { rules: OFF })).status).toBe(200);
        expect((await del(dhaka)).status).toBe(200);
        expect((await (await checkout([product], PICKUP))()).order?.id).toMatch(/^order_/);
        expect((await setProfile(product.id, heavy)).status).toBe(400);
        await create("second");
        expect(await profileOf("second")).toBe(shopProfile);
        await admin("/admin/products/batch", { delete: [(await find("second"))!.id] });

        const pickups = (
          await fulfillment.listShippingOptions(
            {},
            { relations: ["rules", "service_zone.fulfillment_set"] },
          )
        ).filter((o) => o.service_zone.fulfillment_set.type === "pickup");
        const last = pickups.find((o) => `/admin/shipping-options/${o.id}` === pickup)!;
        for (const o of pickups) {
          if (o.id === last.id || o.name === "Truck") continue;
          expect((await del(`/admin/shipping-options/${o.id}`)).status).toBe(200);
        }
        const rule = (attribute: string) => last.rules.find((x) => x.attribute === attribute)!;
        const batch = (body: object) => admin(`${pickup}/rules/batch`, body);
        const before = await fulfillment.listShippingOptions({});
        const { id: zone, fulfillment_set: set } = last.service_zone;
        refused({
          off: await admin(pickup, { shipping_profile_id: shopProfile, rules: OFF }),
          onlyRules: await admin(pickup, { rules: OFF }),
          rulesBatch: await batch({
            update: [{ ...ON[1]!, id: rule("is_return").id, value: "true" }],
          }),
          rulesReplaced: await batch({
            delete: [rule("enabled_in_store").id],
            create: [OFF[0]],
          }),
          remove: await del(pickup),
          zone: await del(`/admin/fulfillment-sets/${set.id}/service-zones/${zone}`),
          set: await del(`/admin/fulfillment-sets/${set.id}`),
          // Delivery back on, with a profile that the products do not have.
          deliveryOn: await admin(outside, { shipping_profile_id: heavy, rules: ON }),
        });
        // The whole location: refused as long as it has any delivery option (issue 2027).
        const location = await del(`/admin/stock-locations/${seeded.locationIds[0]}`);
        expect([location.status, location.data.code]).toEqual([409, "location_in_use"]);
        expect((await fulfillment.listShippingOptions({})).length).toBe(before.length);
        expect((await admin(outside, { rules: ON })).status).toBe(200);
        expect(
          (await batch({ update: [{ ...OFF[0]!, id: rule("enabled_in_store").id }] })).status,
        ).toBe(200);
      });

      it("a refused product leaves the new prices of the others unsaved, in a batch and in a CSV", async () => {
        const heavy = await newProfile("Heavy");
        const one = await create("one");
        const two = await create("two");
        const ids = [one, two].map((p) => p.variants[0]!.id);
        const prices = async () => {
          const { data } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({ entity: "variant", fields: ["id", "prices.amount"], filters: { id: ids } });
          const rows = data as unknown as { id: string; prices: { amount: number }[] }[];
          return ids.map((id) =>
            rows.find((v) => v.id === id)?.prices.map((price) => Number(price.amount)),
          );
        };
        expect(await prices()).toEqual([[2500], [2500]]);

        const res = await admin("/admin/products/batch", {
          update: [
            {
              id: one.id,
              variants: [{ id: ids[0], prices: [{ currency_code: "bdt", amount: 2700 }] }],
            },
            { id: two.id, shipping_profile_id: heavy },
          ],
        });
        expect(res.status).toBe(400);
        expect(res.data.message).toContain('of "By hand two"');
        expect(await prices()).toEqual([[2500], [2500]]);

        const row = (p: Found, handle: string, profile: string) =>
          `${p.id},${handle},By hand ${handle},published,${profile},Default variant,TRUE,2700,Default option,Default option value,${p.variants[0]!.id}`;
        const file = await csvImport([row(one, "one", ""), row(two, "two", heavy)], ",Variant Id");
        expect([file.status, file.data.problems]).toEqual([
          400,
          [{ kind: "profile", product: "By hand two", profile: "Heavy" }],
        ]);
        expect(await prices()).toEqual([[2500], [2500]]);
        expect(await profileOf("two")).toBe(shopProfile);
      });

      it("the type of the last delivery option keeps the code that checkout looks for", async () => {
        await create("product");
        const outside = await seededOption(DELIVERY_OUTSIDE);
        const del = (path: string, headers = owner) => api.delete(path, { headers, ...ok });
        for (const o of await getContainer().resolve(Modules.FULFILLMENT).listShippingOptions({})) {
          if (o.id === outside.id) continue;
          expect((await del(`/admin/shipping-options/${o.id}`)).status).toBe(200);
        }
        const url = `/admin/shipping-option-types/${outside.type.id}`;
        for (const res of [await admin(url, { code: "truck" }), await del(url)]) {
          expect(res.status).toBe(400);
          expect(res.data.message).toContain("it would stop orders for the products");
        }
        expect((await admin(url, { label: "Courier" })).status).toBe(200);
        expect((await seededOption(DELIVERY_OUTSIDE)).id).toBe(outside.id);
        const viewer = (await staffUser(getContainer(), "order_manager")).headers;
        expect((await del(url, viewer)).status).toBe(403);
      });

      it("a pickup option that has another profile already: named, and products are saved as usual", async () => {
        const heavy = await newProfile("Heavy");
        await giveOption(STORE_PICKUP, heavy);
        const note = "has another shipping profile than the delivery options";
        const product = await create("product");
        expect(await profileOf("product")).toBe(shopProfile);
        expect((await (await checkout([product]))()).order?.id).toMatch(/^order_/);

        const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
        const warn = jest.spyOn(logger, "warn");
        const warned = () => warn.mock.calls.filter(([line]) => String(line).includes(note)).length;
        try {
          await repair();
          expect(warned()).toBe(1);
          await notePickupProfiles(getContainer());
          expect(warned()).toBe(2);
          const pickup = await seededOption(STORE_PICKUP);
          const url = `/admin/shipping-options/${pickup.id}`;
          expect((await admin(url, { name: "Showroom" })).status).toBe(200);
          expect((await admin(url, { shipping_profile_id: shopProfile })).status).toBe(200);
          await repair();
          expect(warned()).toBe(2);
        } finally {
          warn.mockRestore();
        }
        expect((await (await checkout([product], PICKUP))()).order?.id).toMatch(/^order_/);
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
