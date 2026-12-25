import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createApiKeysWorkflow,
  createProductsWorkflow,
  createSalesChannelsWorkflow,
  createStockLocationsWorkflow,
  deleteStockLocationsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  revokeApiKeysWorkflow,
} from "@medusajs/medusa/core-flows";
import { forgetOverview, getOverviewRows } from "../../src/lib/products-overview";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { meili, meiliConfig } from "../../src/lib/search/meili";
import { reindexSearch } from "../../src/lib/search/sync";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { flushRevalidation } from "../../src/lib/storefront-revalidate";
import { sellableLocations } from "../../src/lib/stock-state";
import { availableQuantities } from "../../src/workflows/demand/back-in-stock";
import { deleteLocationWorkflow } from "../../src/workflows/stock/delete-location";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

// Issue 1761: the shown stock state agrees with the real cart, whatever is linked to the shop's
// sales channel, and linking, unlinking or deleting a location refreshes the index and the pages.

jest.setTimeout(180 * 1000);

// A throwaway index; the suites share a process, so the env is put back afterwards.
const savedEnv = { ...process.env };
process.env.MEILISEARCH_HOST ??= "http://localhost:7700";
process.env.MEILISEARCH_API_KEY ??= "local-dev-master-key-change-me";
process.env.MEILISEARCH_INDEX = `products_test_${Date.now()}`;

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

const received: string[] = [];
const storefront = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    received.push(...((JSON.parse(body || "{}") as { tags?: string[] }).tags ?? []));
    res.end("{}");
  });
});

async function until(check: () => Promise<boolean> | boolean, what: string) {
  const end = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("stock counts only where the shop sells from (issue 1761)", () => {
      let seeded: Awaited<ReturnType<typeof seedStore>>;
      let store: Record<string, string>;
      let admin: Record<string, string>;
      let main: string;
      let branch: string;
      /** The simple product, and a set of two parts. */
      let camera: { product: string; variant: string; item: string };
      let set: { product: string; variant: string; parts: string[] };

      beforeAll(async () => {
        await new Promise<void>((r) => storefront.listen(0, "127.0.0.1", r));
        process.env.STOREFRONT_URL = `http://127.0.0.1:${(storefront.address() as AddressInfo).port}`;
        process.env.REVALIDATE_SECRET = "0".repeat(64);
      });

      afterAll(async () => {
        await meili(meiliConfig()!, "DELETE", `/indexes/${meiliConfig()!.index}`).catch(() => {});
        await new Promise((r) => storefront.close(r));
        for (const k of [
          "STOREFRONT_URL",
          "REVALIDATE_SECRET",
          "MEILISEARCH_HOST",
          "MEILISEARCH_API_KEY",
          "MEILISEARCH_INDEX",
        ]) {
          if (savedEnv[k] === undefined) delete process.env[k];
          else process.env[k] = savedEnv[k];
        }
      });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        forgetOverview();
        store = { "x-publishable-api-key": seeded.publishableKey };
        admin = (await staffUser(container, "owner")).headers;
        main = seeded.locationIds[0]!;
        const { result: places } = await createStockLocationsWorkflow(container).run({
          input: { locations: [{ name: "Branch" }] },
        });
        branch = places[0]!.id;
        const parts = await container
          .resolve(Modules.INVENTORY)
          .createInventoryItems([{ sku: "PART-1" }, { sku: "PART-2" }]);
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const product = (title: string, inventory_items?: object[]) => ({
          title,
          status: ProductStatus.PUBLISHED,
          shipping_profile_id: profile!.id,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              sku: title,
              options: { Default: "Default" },
              manage_inventory: true,
              allow_backorder: false,
              prices: [{ currency_code: "bdt", amount: 2500 }],
              ...(inventory_items ? { inventory_items } : {}),
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("camera"),
              product(
                "camera-set",
                parts.map((p) => ({ inventory_item_id: p.id, required_quantity: 1 })),
              ),
            ] as never,
          },
        });
        const [c, s] = ["camera", "camera-set"].map((h) => result.find((p) => p.handle === h)!);
        const { data } = await container.resolve("query").graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: c!.variants[0]!.id },
        });
        camera = {
          product: c!.id,
          variant: c!.variants[0]!.id,
          item: (data[0] as { inventory_items: { inventory_item_id: string }[] })
            .inventory_items[0]!.inventory_item_id,
        };
        set = { product: s!.id, variant: s!.variants[0]!.id, parts: parts.map((p) => p.id) };
      });

      const stock = (inventory_item_id: string, location_id: string, stocked_quantity: number) =>
        getContainer()
          .resolve(Modules.INVENTORY)
          .createInventoryLevels([{ inventory_item_id, location_id, stocked_quantity }]);

      const channels = async (location: string, body: { add?: string[]; remove?: string[] }) => {
        const res = await api.post(`/admin/stock-locations/${location}/sales-channels`, body, {
          headers: admin,
          ...ok,
        });
        expect(res.status).toBe(200);
      };

      const newCart = (variant_id: string, quantity: number) =>
        api.post(
          "/store/carts",
          {
            region_id: seeded.regionId,
            email: "stock@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id, quantity }],
          },
          { headers: store, ...ok },
        );

      /**
       * Units the shop shows (3 or fewer: the exact count; 4: "in stock"), after checking that
       * the product page, the list, the admin overview and the alerts' count agree, and that the
       * real cart takes exactly that many.
       */
      async function shownUnits(p: { product: string; variant: string }) {
        const one = (await api.get(`/store/products/${p.product}`, { headers: store })).data
          .product;
        const list = (await api.get(`/store/products?id=${p.product}`, { headers: store })).data
          .products[0];
        const { rows } = await getOverviewRows(getContainer(), true);
        const row = rows.find((r) => r.id === p.product)!;
        for (const s of [list, one.variants[0], row]) {
          expect(s.stock_state).toBe(one.stock_state);
          expect(s.low_stock_qty).toBe(one.low_stock_qty);
        }
        const units = one.stock_state === "out" ? 0 : (one.low_stock_qty ?? 4);
        const alerts = await availableQuantities(getContainer(), [p.variant]);
        expect(Math.min(4, alerts.get(p.variant)!)).toBe(units);
        for (let n = 1; n <= 4; n++) {
          expect([n, (await newCart(p.variant, n)).status]).toEqual([n, n <= units ? 200 : 400]);
        }
        return units;
      }

      it("one linked location, as both shops have: the state and the cart as before", async () => {
        await stock(camera.item, main, 3);
        for (const part of set.parts) await stock(part, main, 2);
        expect(await shownUnits(camera)).toBe(3);
        expect(await shownUnits(set)).toBe(2);
      });

      it("a location that is not linked, or linked to another channel only, does not count", async () => {
        await stock(camera.item, branch, 9);
        expect(await shownUnits(camera)).toBe(0);
        const { result } = await createSalesChannelsWorkflow(getContainer()).run({
          input: { salesChannelsData: [{ name: "Wholesale" }] },
        });
        await channels(branch, { add: [result[0]!.id] });
        expect(await shownUnits(camera)).toBe(0);
        await stock(camera.item, main, 1);
        expect(await shownUnits(camera)).toBe(1);
      });

      it("two linked locations: one line comes from one of them (issue 1775); a deleted one stops counting", async () => {
        await stock(camera.item, main, 1);
        await stock(camera.item, branch, 2);
        await channels(branch, { add: [seeded.salesChannelId] });
        expect(await shownUnits(camera)).toBe(2);
        // The admin refuses this while stock is there (issue 2027); Medusa's own leaves the stock level.
        await deleteStockLocationsWorkflow(getContainer()).run({ input: { ids: [branch] } });
        const left = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ location_id: branch });
        expect(left).toHaveLength(1);
        expect(await shownUnits(camera)).toBe(1);
      });

      it("a set counts only at a location that has all its parts (issue 1775)", async () => {
        await stock(set.parts[0]!, main, 2);
        await stock(set.parts[1]!, branch, 3);
        expect(await shownUnits(set)).toBe(0);
        await channels(branch, { add: [seeded.salesChannelId] });
        expect(await shownUnits(set)).toBe(0);
        await stock(set.parts[0]!, branch, 1);
        expect(await shownUnits(set)).toBe(1);
      });

      it("no linked location at all: not shown as sold out, the owner is alerted, no emails", async () => {
        await stock(camera.item, main, 3);
        for (const id of seeded.locationIds) {
          await channels(id, { remove: [seeded.salesChannelId] });
        }
        const error = jest.spyOn(getContainer().resolve("logger"), "error");
        const { product } = (await api.get(`/store/products/${camera.product}`, { headers: store }))
          .data;
        const alerts = error.mock.calls.map((c) => String(c[0]));
        error.mockRestore();
        // The hourly alert may have been logged by the refresh that follows the unlinking.
        if (alerts.length) expect(alerts.join()).toContain("[jobs] ALERT stock: no stock location");
        expect(product).toMatchObject({ stock_state: "low", low_stock_qty: 3 });
        expect((await newCart(camera.variant, 1)).status).toBe(400);
        expect((await availableQuantities(getContainer(), [camera.variant])).size).toBe(0);
      });

      it("checkout: a set is ordered from the one location that has all its parts", async () => {
        await stock(set.parts[0]!, main, 2);
        await stock(set.parts[0]!, branch, 2);
        await stock(set.parts[1]!, branch, 3);
        await channels(branch, { add: [seeded.salesChannelId] });
        const res = await checkout(set.variant, 1);
        expect([res.status, res.data.type]).toEqual([200, "order"]);
        // Medusa alone would take part 1 from the main shop.
        const taken = await getContainer()
          .resolve(Modules.INVENTORY)
          .listReservationItems({ inventory_item_id: set.parts });
        expect(taken.map((r) => r.location_id)).toEqual([branch, branch]);
        expect(await shownUnits(set)).toBe(1);
      });

      it("public answers carry only the stock state", async () => {
        await stock(camera.item, main, 57);
        const item = (await checkout(camera.variant, 2)).data.order.items[0];
        expect(item.quantity).toBe(2);
        const cart = (await newCart(camera.variant, 1)).data.cart.id as string;
        const levels = "inventory_items.inventory.location_levels";
        const variantFields = (at: string) => [
          `*${at}${levels}`,
          `*${at}inventory`,
          `+${at}inventory.stocked_quantity`,
          `+${at}inventory_quantity`,
        ];
        const get = (path: string, params: object) =>
          api.get(path, { headers: store, params, ...ok });
        for (const [path, at] of [
          ["/store/products", "variants."],
          [`/store/products/${camera.product}`, "variants."],
          ["/store/product-variants", ""],
          [`/store/product-variants/${camera.variant}`, ""],
          [`/store/carts/${cart}`, "items.variant."],
        ] as const) {
          for (const fields of variantFields(at)) {
            const res = await get(path, { fields });
            expect([path, fields, res.status]).toEqual([path, fields, 200]);
            expect(JSON.stringify(res.data)).not.toMatch(
              /"(raw_)?(inventory|reservation|location_level|(stocked|reserved|incoming|available)_quantity")/,
            );
          }
        }
        const { products } = (
          await get("/store/products", { fields: "+variants.inventory_quantity" })
        ).data;
        const shown = products.find((p: { id: string }) => p.id === camera.product);
        expect(shown).toMatchObject({ stock_state: "in", variants: [{ stock_state: "in" }] });

        for (const params of [
          { order: "variants.inventory_quantity" },
          { order: `-variants.${levels}` },
          { order: "variants.inventory.stocked_quantity" },
          { "order[inventory_quantity]": "ASC" },
          { "variants[inventory_quantity][$gt]": 5 },
        ]) {
          expect([params, (await get("/store/products", params)).status]).toEqual([params, 400]);
        }
        const res = await get("/store/products", { order: "-created_at" });
        expect([res.status, res.data.products.length]).toEqual([200, 2]);
      });

      it("an order opened with its token carries no stock numbers either", async () => {
        await stock(camera.item, main, 57);
        const { order, order_token } = (await checkout(camera.variant, 2)).data;
        const at = "items.variant.";
        for (const fields of [
          `*${at}inventory_items.inventory.location_levels`,
          `*${at}inventory`,
          `+${at}inventory.stocked_quantity`,
          `+${at}inventory_quantity`,
        ]) {
          const res = await api.get(`/store/orders/${order.id}`, {
            headers: { ...store, "x-order-token": order_token },
            params: { fields },
            ...ok,
          });
          expect([fields, res.status, res.data.order?.id]).toEqual([fields, 200, order.id]);
          expect(JSON.stringify(res.data)).not.toMatch(
            /"(raw_)?(inventory|reservation|location_level|(stocked|reserved|incoming|available)_quantity")/,
          );
        }
      });

      async function checkout(variant: string, quantity: number) {
        const cartId = (await newCart(variant, quantity)).data.cart.id;
        const shipping = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const option = shipping.find((o) => o.type.code === DELIVERY_DHAKA)!;
        const headers = store;
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: option.id },
          { headers },
        );
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cartId }, { headers });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers },
        );
        return api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
      }

      it("the shop's channel is the one of its publishable key, not the store's default (issue 1775)", async () => {
        const container = getContainer();
        const { result } = await createSalesChannelsWorkflow(container).run({
          input: { salesChannelsData: [{ name: "Wholesale" }] },
        });
        const wholesale = result[0]!.id;
        await channels(branch, { add: [wholesale] });
        // Another key of the same installation, with the other channel.
        const { result: keys } = await createApiKeysWorkflow(container).run({
          input: {
            api_keys: [{ title: "Other site", type: "publishable", created_by: "test" }],
          },
        });
        const other = keys[0]!;
        const link = (change: { add?: string[]; remove?: string[] }) =>
          linkSalesChannelsToApiKeyWorkflow(container).run({ input: { id: other.id, ...change } });
        await link({ add: [wholesale] });
        const places = async () => [...((await sellableLocations(container)) ?? [])].sort();
        const shop = [...seeded.locationIds].sort();
        const error = jest.spyOn(container.resolve("logger"), "error");
        const alerts = () =>
          error.mock.calls.filter((c) => String(c[0]).includes("publishable key")).length;
        try {
          // No key set: the store's default channel.
          expect(await places()).toEqual(shop);
          process.env.MEDUSA_PUBLISHABLE_KEY = seeded.publishableKey;
          expect(await places()).toEqual(shop);
          process.env.MEDUSA_PUBLISHABLE_KEY = other.token;
          expect(await places()).toEqual([branch]);
          expect(alerts()).toBe(0);

          // A key that gets a second channel refreshes the pages; it cannot say which one is the
          // shop's, and Medusa refuses its carts: the default channel, and an alert.
          await flushRevalidation();
          received.length = 0;
          await link({ add: [seeded.salesChannelId] });
          await until(() => received.includes("listing"), "listings refreshed");
          expect(await places()).toEqual(shop);
          expect(alerts()).toBe(1);

          await link({ remove: [seeded.salesChannelId] });
          expect(await places()).toEqual([branch]);
          await revokeApiKeysWorkflow(container).run({
            input: { selector: { id: other.id }, revoke: { revoked_by: "test" } },
          });
          expect(await places()).toEqual(shop);
          process.env.MEDUSA_PUBLISHABLE_KEY = "pk_unknown";
          expect(await places()).toEqual(shop);
        } finally {
          error.mockRestore();
          if (savedEnv.MEDUSA_PUBLISHABLE_KEY === undefined)
            delete process.env.MEDUSA_PUBLISHABLE_KEY;
          else process.env.MEDUSA_PUBLISHABLE_KEY = savedEnv.MEDUSA_PUBLISHABLE_KEY;
        }
      });

      it("linking, unlinking and deleting a location refresh the index and the product page", async () => {
        const cfg = meiliConfig()!;
        await stock(camera.item, main, 0);
        await stock(camera.item, branch, 9);
        await reindexSearch(getContainer());
        const indexed = async () =>
          (
            await meili<{ stock_state?: string }>(
              cfg,
              "GET",
              `/indexes/${cfg.index}/documents/${camera.product}`,
            ).catch(() => undefined)
          )?.stock_state;
        await until(async () => (await indexed()) === "out", "first index");
        const refreshed = async (state: string, change: () => Promise<unknown>) => {
          await flushRevalidation();
          received.length = 0;
          await change();
          await until(async () => (await indexed()) === state, `index says ${state}`);
          await until(() => received.includes("product:camera"), "product page refreshed");
          expect(received).toContain("listing");
        };
        await refreshed("in", () => channels(branch, { add: [seeded.salesChannelId] }));
        await refreshed("out", () => channels(branch, { remove: [seeded.salesChannelId] }));
        await refreshed("in", () => channels(branch, { add: [seeded.salesChannelId] }));
        await refreshed("out", () =>
          deleteLocationWorkflow(getContainer()).run({ input: { location_id: branch } }),
        );
      });
    });
  },
});
