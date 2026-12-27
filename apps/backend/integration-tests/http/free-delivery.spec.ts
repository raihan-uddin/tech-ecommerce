import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, createShippingOptionsWorkflow } from "@medusajs/medusa/core-flows";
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

      const adminFreeOver = async () =>
        (await api.get("/admin/settings/delivery", opts(owner.headers))).data.value.free_over;

      type AdminPrice = {
        id: string;
        amount: number;
        currency_code: string;
        price_rules: { attribute: string; operator: string; value: string }[];
      };
      const optionId = async (code: string) =>
        (
          await getContainer()
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] })
        ).find((o) => o.type.code === code)!.id;

      /**
       * Rewrites one option's prices through Medusa's own admin API, as its shipping-option
       * screen does: `change` gets each free-delivery price and returns its new threshold, or
       * null to delete it. `filled`: columns that were empty and get an amount.
       */
      const editWaivers = async (
        code: string,
        change: (current: number) => number | null,
        filled: object[] = [],
      ) => {
        const id = await optionId(code);
        const got = await api.get(
          `/admin/shipping-options/${id}?fields=id,*prices,*prices.price_rules`,
          opts(owner.headers),
        );
        const prices = (got.data.shipping_option.prices as AdminPrice[]).flatMap((p) => {
          const region = p.price_rules.find((r) => r.attribute === "region_id");
          const waiver = p.price_rules.find((r) => r.attribute === "item_total");
          const next = waiver ? change(Number(waiver.value)) : undefined;
          if (next === null) return [];
          return [
            {
              id: p.id,
              amount: p.amount,
              ...(region ? { region_id: region.value } : { currency_code: p.currency_code }),
              ...(next !== undefined && {
                rules: [{ attribute: "item_total", operator: "gte", value: next }],
              }),
            },
          ];
        });
        const res = await api.post(
          `/admin/shipping-options/${id}`,
          { prices: [...prices, ...filled] },
          opts(owner.headers),
        );
        expect(res.status).toBe(200);
      };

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
          unequal_prices: [],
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

      it("nothing is stored as a setting: the amount is read back from the prices", async () => {
        await setFreeOver(5000);
        const rows = await getContainer()
          .resolve<{ listShopSettings(f: object): Promise<unknown[]> }>("shop_settings")
          .listShopSettings({ key: "delivery" });
        expect(rows).toEqual([]);
        expect(await adminFreeOver()).toBe(5000);
      });

      it("a waiver edited in Medusa's shipping-option screen: the shop follows, or says nothing", async () => {
        await setFreeOver(5000);
        // Both options moved to 8000 there: the shop and the Delivery tab show 8000.
        await editWaivers(DELIVERY_DHAKA, () => 8000);
        // In between, the two zones disagree: no promise.
        expect(await storeFreeOver()).toBeNull();
        expect(await adminFreeOver()).toBeNull();
        await editWaivers(DELIVERY_OUTSIDE, () => 8000);
        expect(await storeFreeOver()).toBe(8000);
        expect(await adminFreeOver()).toBe(8000);
        const cart = await cartOf(8000);
        expect(await offered(cart.id)).toMatchObject({
          [DELIVERY_DHAKA]: 0,
          [DELIVERY_OUTSIDE]: 0,
        });
        expect((await offered((await cartOf(7999)).id))[DELIVERY_DHAKA]).toBe(fees.insideDhaka);

        // The waiver deleted from one zone: that zone charges again, so no promise.
        await editWaivers(DELIVERY_OUTSIDE, () => null);
        expect(await storeFreeOver()).toBeNull();
        expect(await offered(cart.id)).toMatchObject({
          [DELIVERY_DHAKA]: 0,
          [DELIVERY_OUTSIDE]: fees.outsideDhaka,
        });
        // Deleted everywhere: off.
        await editWaivers(DELIVERY_DHAKA, () => null);
        expect(await storeFreeOver()).toBeNull();
        expect(await adminFreeOver()).toBeNull();
        // Saving on the Delivery tab makes every zone agree again.
        expect((await setFreeOver(6000)).data.value).toEqual({ free_over: 6000 });
        expect(await storeFreeOver()).toBe(6000);
      });

      it("a new home-delivery option without a waiver: no promise until the amount is saved again", async () => {
        await setFreeOver(5000);
        const container = getContainer();
        const [dhaka] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({ id: await optionId(DELIVERY_DHAKA) });
        await createShippingOptionsWorkflow(container).run({
          input: [
            {
              name: "Express delivery",
              price_type: "flat" as const,
              provider_id: dhaka!.provider_id,
              service_zone_id: dhaka!.service_zone_id,
              shipping_profile_id: dhaka!.shipping_profile_id,
              type: { label: "Express", description: "Express", code: "delivery-express" },
              prices: [{ currency_code: "bdt", amount: 200 }],
              rules: [
                { attribute: "enabled_in_store", value: "true", operator: "eq" as const },
                { attribute: "is_return", value: "false", operator: "eq" as const },
              ],
            },
          ],
        });
        expect(await storeFreeOver()).toBeNull();
        expect((await offered((await cartOf(5000)).id))["delivery-express"]).toBe(200);

        expect((await setFreeOver(5000)).status).toBe(200);
        expect(await storeFreeOver()).toBe(5000);
        expect((await offered((await cartOf(5000)).id))["delivery-express"]).toBe(0);
      });

      /** Fills an option's two columns in the admin, "Price BDT" and "Price Bangladesh"; null = empty. */
      const setColumns = async (code: string, plain: number | null, region: number | null) => {
        const res = await api.post(
          `/admin/shipping-options/${await optionId(code)}`,
          {
            prices: [
              ...(plain === null ? [] : [{ currency_code: "bdt", amount: plain }]),
              ...(region === null ? [] : [{ region_id: regionId, amount: region }]),
            ],
          },
          opts(owner.headers),
        );
        expect(res.status).toBe(200);
      };
      const website = async () =>
        (await api.get("/store/settings/storefront", { headers: store })).data.storefront.delivery;

      it("the website states what checkout charges, also when the two price columns differ", async () => {
        const cases: [string, number | null, number | null, number][] = [
          ["both", 500, 70, 70],
          ["the region's is higher", 70, 500, 500],
          ["only Price BDT", 90, null, 90],
          ["only Price Bangladesh", null, 110, 110],
        ];
        for (const [name, plain, region, charged] of cases) {
          await setColumns(DELIVERY_DHAKA, plain, region);
          const cart = await cartOf(1000);
          expect([name, (await website()).inside_dhaka]).toEqual([name, charged]);
          expect([name, (await offered(cart.id))[DELIVERY_DHAKA]]).toEqual([name, charged]);
          expect([name, await choose(cart.id, DELIVERY_DHAKA)]).toEqual([name, charged]);
          const {
            data: { payment_collection },
          } = await api.post(
            "/store/payment-collections",
            { cart_id: cart.id },
            { headers: store },
          );
          await api.post(
            `/store/payment-collections/${payment_collection.id}/payment-sessions`,
            { provider_id: COD_PROVIDER },
            { headers: store },
          );
          const done = await api.post(`/store/carts/${cart.id}/complete`, {}, { headers: store });
          expect([name, done.data.order]).toMatchObject([
            name,
            { shipping_total: charged, total: 1000 + charged },
          ]);
        }
        // The other options are as they were.
        expect(await website()).toMatchObject({ outside_dhaka: fees.outsideDhaka, pickup: 0 });
      });

      it("free delivery stays right when the two price columns differ", async () => {
        await setColumns(DELIVERY_DHAKA, 500, 70);
        await setColumns(DELIVERY_OUTSIDE, null, 130);
        expect((await setFreeOver(5000)).status).toBe(200);
        expect(await website()).toMatchObject({
          inside_dhaka: 70,
          outside_dhaka: 130,
          free_over: 5000,
        });
        expect(await offered((await cartOf(5000)).id)).toMatchObject({
          [DELIVERY_DHAKA]: 0,
          [DELIVERY_OUTSIDE]: 0,
        });
        expect(await offered((await cartOf(4999)).id)).toMatchObject({
          [DELIVERY_DHAKA]: 70,
          [DELIVERY_OUTSIDE]: 130,
        });
      });

      it("a price column filled after free delivery was set: still free, and the shop still says so", async () => {
        await setColumns(DELIVERY_DHAKA, 90, null);
        await setColumns(DELIVERY_OUTSIDE, null, 130);
        await setFreeOver(5000);
        const keep = (amount: number) => amount;
        await editWaivers(DELIVERY_DHAKA, keep, [{ region_id: regionId, amount: 70 }]);
        await editWaivers(DELIVERY_OUTSIDE, keep, [{ currency_code: "bdt", amount: 500 }]);
        expect(await offered((await cartOf(5000)).id)).toMatchObject({
          [DELIVERY_DHAKA]: 0,
          [DELIVERY_OUTSIDE]: 0,
        });
        expect(await offered((await cartOf(4999)).id)).toMatchObject({
          [DELIVERY_DHAKA]: 70,
          [DELIVERY_OUTSIDE]: 130,
        });
        expect(await website()).toMatchObject({
          inside_dhaka: 70,
          outside_dhaka: 130,
          free_over: 5000,
        });
        expect(await adminFreeOver()).toBe(5000);
      });

      it("admin: names the options whose two price columns differ", async () => {
        await setColumns(DELIVERY_DHAKA, 500, 70);
        await setColumns(DELIVERY_OUTSIDE, null, 130);
        const { data } = await api.get("/admin/settings/delivery", opts(owner.headers));
        expect(data.unequal_prices).toEqual([
          {
            id: await optionId(DELIVERY_DHAKA),
            name: "Delivery inside Dhaka",
            plain: 500,
            region: 70,
          },
        ]);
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
        expect(await adminFreeOver()).toBe(5000);
        expect(await storeFreeOver()).toBe(5000);
        expect((await offered((await cartOf(5000)).id))[DELIVERY_DHAKA]).toBe(0);
        expect((await offered((await cartOf(4999)).id))[DELIVERY_DHAKA]).toBe(fees.insideDhaka);
      });
    });
  },
});
