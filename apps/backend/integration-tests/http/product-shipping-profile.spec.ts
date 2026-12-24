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
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import { shippingProfileLinks } from "../../src/lib/shop-shipping-profile";
import shippingProfileRepair from "../../src/scripts/shipping-profile-repair";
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
        const [heavy] = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .createShippingProfiles([{ name: "Heavy", type: "heavy" }]);
        await create("by-form");
        await create("by-form-chosen", { shipping_profile_id: heavy!.id });
        const batch = await admin("/admin/products/batch", {
          create: [form("by-batch"), form("by-batch-chosen", { shipping_profile_id: heavy!.id })],
        });
        expect(batch.status).toBe(200);

        const csv = [
          "Product Id,Product Handle,Product Title,Product Status,Shipping Profile Id,Variant Title,Variant Manage Inventory,Variant Price BDT,Variant Option 1 Name,Variant Option 1 Value",
          ",by-csv,By CSV,published,,One,TRUE,2500,Size,One",
          `,by-csv-chosen,By CSV chosen,published,${heavy!.id},One,TRUE,2500,Size,One`,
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
        for (let i = 0; i < 100 && !(await profileOf("by-csv")); i++) {
          await new Promise((r) => setTimeout(r, 100));
        }

        for (const way of ["by-form", "by-batch", "by-csv"]) {
          expect([way, await profileOf(way)]).toEqual([way, shopProfile]);
          expect([way, await profileOf(`${way}-chosen`)]).toEqual([way, heavy!.id]);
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
        await create("chosen", { shipping_profile_id: heavy!.id });
        const old = await createWithout("old");
        const oldUntracked = await createWithout("old-untracked", false);
        expect(await listed()).toEqual([2, "old, old-untracked"]);

        const alone = await checkout([old]);
        const mixed = await checkout([old, good], PICKUP);
        const untracked = await checkout([oldUntracked, good]);
        expect((await alone()).refused).toContain(REFUSED);
        expect((await mixed()).refused).toContain(REFUSED);
        const placed = await (await checkout([oldUntracked]))();

        const dry = await repair();
        expect(dry).toEqual([
          "[dry run] old (published)",
          "[dry run] old-untracked (published)",
          "[dry run] 2 of 4 products had no shipping profile. Nothing written: run again with apply.",
        ]);
        expect(await listed()).toEqual([2, "old, old-untracked"]);

        expect(await repair("apply")).toContain(
          "2 of 4 products had no shipping profile; they have the shop's one now.",
        );
        expect(await listed()).toEqual([0, null]);
        for (const [handle, id] of [
          ["old", shopProfile],
          ["old-untracked", shopProfile],
          ["good", shopProfile],
          ["chosen", heavy!.id],
        ]) {
          expect([handle, await profileOf(handle!)]).toEqual([handle, id]);
        }
        expect(await repair("apply")).toEqual([
          "0 of 4 products had no shipping profile; they have the shop's one now.",
        ]);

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
        const fulfillment = getContainer().resolve(Modules.FULFILLMENT);
        const [heavy] = await fulfillment.createShippingProfiles([
          { name: "Heavy", type: "heavy" },
        ]);
        const old = await createWithout("old");
        const [option] = await fulfillment.listShippingOptions({}, { relations: ["type"] });
        await fulfillment.createShippingOptions({
          name: "Truck",
          price_type: "flat",
          provider_id: option!.provider_id,
          service_zone_id: option!.service_zone_id,
          shipping_profile_id: heavy!.id,
          type: { label: "Truck", description: "Truck", code: "truck" },
        });

        const res = await admin("/admin/products", form("unclear"));
        expect(res.status).toBe(400);
        expect(res.data.message).toContain("choose the shipping profile of the product");
        expect(await find("unclear")).toBeUndefined();
        await expect(repair("apply")).rejects.toThrow("more than one shipping profile");
        expect((await find("old"))!.shipping_profile?.id).toBeUndefined();
        expect(old.id).toMatch(/^prod_/);

        await create("clear", { shipping_profile_id: heavy!.id });
        expect(await profileOf("clear")).toBe(heavy!.id);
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
