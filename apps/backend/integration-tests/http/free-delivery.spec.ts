import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  seedStore,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const clients = loadAllClients();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Free home delivery over a threshold the shop enters in admin (issue 964).
    describe.each(clients.map((c) => [c.id, c] as const))("free delivery: %s", (_id, client) => {
      const fees = (client.seed as { delivery: { insideDhaka: number; outsideDhaka: number } })
        .delivery;
      let store: { "x-publishable-api-key": string };
      let regionId: string;
      let salesChannelId: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const setFreeOver = (free_over: unknown, headers: object = owner.headers) =>
        api.post("/admin/settings/delivery", { value: { free_over } }, opts(headers));
      const storeFreeOver = async () =>
        (await api.get("/store/settings/storefront", { headers: store })).data.storefront.delivery
          .free_over;

      /** A product with one variant priced `amount` taka. */
      const variantAt = async (amount: number) => {
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title: `Camera ${amount} ${Math.random()}`,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount }],
                  },
                ],
              },
            ],
          },
        });
        return result[0]!.variants[0]!.id;
      };

      /** A cart holding one item of `amount` taka, with a delivery address. */
      const cartOf = async (amount: number) => {
        const res = await api.post(
          "/store/carts",
          {
            region_id: regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: [{ variant_id: await variantAt(amount), quantity: 1 }],
          },
          { headers: store },
        );
        return res.data.cart as { id: string };
      };

      /** What checkout offers this cart: fee by shipping option type code. */
      const offered = async (cartId: string) => {
        const res = await api.get(`/store/shipping-options?cart_id=${cartId}`, { headers: store });
        return Object.fromEntries(
          (
            res.data.shipping_options as {
              id: string;
              amount: number;
              type: { code: string };
            }[]
          ).map((o) => [o.type.code, o.amount]),
        );
      };

      /** Chooses the shipping option with this type code; the cart's shipping total after. */
      const choose = async (cartId: string, code: string) => {
        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const res = await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === code)!.id },
          { headers: store },
        );
        return res.data.cart.shipping_total as number;
      };

      const shippingTotal = async (cartId: string) =>
        (await api.get(`/store/carts/${cartId}`, { headers: store })).data.cart
          .shipping_total as number;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        salesChannelId = seeded.salesChannelId;
        await seedRoles(container);
        await seedSettings(container, client);
        owner = await staffUser(container, "owner");
      });

      it("is off until the shop enters an amount: no client is seeded with one", async () => {
        expect((await api.get("/admin/settings/delivery", opts(owner.headers))).data).toEqual({
          key: "delivery",
          value: { free_over: null },
        });
        expect(await storeFreeOver()).toBeNull();
        const cart = await cartOf(50000);
        expect(await offered(cart.id)).toEqual({
          [DELIVERY_DHAKA]: fees.insideDhaka,
          [DELIVERY_OUTSIDE]: fees.outsideDhaka,
          [STORE_PICKUP]: 0,
        });
        expect(await choose(cart.id, DELIVERY_OUTSIDE)).toBe(fees.outsideDhaka);
      });

      it("on: a cart at the threshold ships free in every zone, one just under pays the zone fee", async () => {
        const saved = await setFreeOver(5000);
        expect(saved.status).toBe(200);
        expect(saved.data).toEqual({ key: "delivery", value: { free_over: 5000 } });
        expect(await storeFreeOver()).toBe(5000);
        // The fees the storefront shows before a cart exists are still the plain fees.
        expect(
          (await api.get("/store/settings/storefront", { headers: store })).data.storefront
            .delivery,
        ).toEqual({
          inside_dhaka: fees.insideDhaka,
          outside_dhaka: fees.outsideDhaka,
          pickup: 0,
          free_over: 5000,
        });

        const at = await cartOf(5000);
        expect(await offered(at.id)).toEqual({
          [DELIVERY_DHAKA]: 0,
          [DELIVERY_OUTSIDE]: 0,
          [STORE_PICKUP]: 0,
        });
        expect(await choose(at.id, DELIVERY_DHAKA)).toBe(0);
        expect(await choose(at.id, DELIVERY_OUTSIDE)).toBe(0);

        const under = await cartOf(4999);
        expect(await offered(under.id)).toEqual({
          [DELIVERY_DHAKA]: fees.insideDhaka,
          [DELIVERY_OUTSIDE]: fees.outsideDhaka,
          [STORE_PICKUP]: 0,
        });
        expect(await choose(under.id, DELIVERY_DHAKA)).toBe(fees.insideDhaka);
        expect(await choose(under.id, DELIVERY_OUTSIDE)).toBe(fees.outsideDhaka);
      });

      it("the completed order records shipping 0 and the items total", async () => {
        await setFreeOver(5000);
        const cart = await cartOf(5000);
        await choose(cart.id, DELIVERY_OUTSIDE);
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cart.id }, { headers: store });
        await api.post(
          `/store/payment-collections/${payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers: store },
        );
        const done = await api.post(`/store/carts/${cart.id}/complete`, {}, { headers: store });
        expect(done.data.type).toBe("order");
        expect(done.data.order).toMatchObject({ shipping_total: 0, total: 5000 });
        const order = await api.get(
          `/admin/orders/${done.data.order.id}?fields=shipping_total,total,*shipping_methods`,
          opts(owner.headers),
        );
        expect(order.data.order).toMatchObject({ shipping_total: 0, total: 5000 });
        expect(order.data.order.shipping_methods[0].amount).toBe(0);
      });

      it("a cart that crosses the threshold after delivery was chosen is re-priced, both ways", async () => {
        await setFreeOver(5000);
        const cart = await cartOf(4000);
        expect(await choose(cart.id, DELIVERY_DHAKA)).toBe(fees.insideDhaka);
        const added = await api.post(
          `/store/carts/${cart.id}/line-items`,
          { variant_id: await variantAt(1000), quantity: 1 },
          { headers: store },
        );
        expect(added.data.cart.shipping_total).toBe(0);
        const line = added.data.cart.items.find(
          (i: { unit_price: number }) => i.unit_price === 1000,
        );
        await api.delete(`/store/carts/${cart.id}/line-items/${line.id}`, { headers: store });
        expect(await shippingTotal(cart.id)).toBe(fees.insideDhaka);
      });

      it("a changed amount applies at once; clearing the field switches it off again", async () => {
        await setFreeOver(5000);
        const cart = await cartOf(5000);
        expect((await offered(cart.id))[DELIVERY_DHAKA]).toBe(0);

        expect((await setFreeOver(8000)).status).toBe(200);
        expect(await storeFreeOver()).toBe(8000);
        expect((await offered(cart.id))[DELIVERY_DHAKA]).toBe(fees.insideDhaka);
        expect((await offered((await cartOf(8000)).id))[DELIVERY_OUTSIDE]).toBe(0);

        expect((await setFreeOver(null)).status).toBe(200);
        expect(await storeFreeOver()).toBeNull();
        expect(await offered((await cartOf(90000)).id)).toEqual({
          [DELIVERY_DHAKA]: fees.insideDhaka,
          [DELIVERY_OUTSIDE]: fees.outsideDhaka,
          [STORE_PICKUP]: 0,
        });
        // Nothing left behind in Medusa's prices.
        const rules = await getContainer()
          .resolve(Modules.PRICING)
          .listPriceRules({ attribute: ["item_total"] });
        expect(rules).toEqual([]);
      });

      it("admin: settings.edit only, a positive whole amount or null, audited", async () => {
        const container = getContainer();
        for (const role of ["accounts", "sales_showroom", "content_seo"]) {
          const user = await staffUser(container, role);
          expect([role, (await setFreeOver(5000, user.headers)).status]).toEqual([role, 403]);
        }
        expect((await setFreeOver(5000, {})).status).toBe(401);
        for (const bad of [0, -100, 4999.5, "5000", undefined]) {
          const res = await setFreeOver(bad);
          expect([bad, res.status]).toEqual([bad, 400]);
          expect(res.data.message).toMatch(/free_over/);
        }
        expect(await storeFreeOver()).toBeNull();

        await setFreeOver(5000);
        await setFreeOver(null);
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries(
            { action: "settings.delivery.update" },
            { order: { created_at: "ASC" } },
          );
        expect(entries).toHaveLength(2);
        expect(entries[0]).toMatchObject({
          actor_user_id: owner.user.id,
          entity_type: "shop_setting",
          entity_id: "delivery",
          before: { free_over: null },
          after: { free_over: 5000 },
        });
        expect(entries[1]).toMatchObject({
          before: { free_over: 5000 },
          after: { free_over: null },
        });
      });

      it("fail-closed: if the audit entry cannot be written, the fee stays as it was", async () => {
        const container = getContainer();
        await setFreeOver(5000);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("down"));
        const res = await setFreeOver(null);
        spy.mockRestore();
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(
          await container
            .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
            .getSetting("delivery"),
        ).toEqual({ free_over: 5000 });
        expect((await offered((await cartOf(5000)).id))[DELIVERY_DHAKA]).toBe(0);
        expect((await offered((await cartOf(4999)).id))[DELIVERY_DHAKA]).toBe(fees.insideDhaka);
      });
    });
  },
});
