import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createPriceListsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { MIN_SPEND_ATTRIBUTE } from "../../src/lib/coupon";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
  seedStore,
} from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { loadAllClients } from "../helpers/clients";
import { newCustomer } from "../helpers/customer";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const clients = loadAllClients();
const ok = { validateStatus: () => true };
const SSL = "https://sandbox.sslcommerz.com";
const SSL_PROVIDER = "pp_sslcommerz_default";
// Obviously fake values, built at run time; no real key is ever used in tests.
const fake = (name: string) => ["test", name, "0".repeat(8)].join("-");

const MESSAGE = "Prices in this cart have changed. Confirm today's total to continue.";
const GONE = "Some products in this cart are not sold now.";

/** SSLCOMMERZ from its docs: starts a payment, and answers "VALID" once the test says paid. */
function mockGateway() {
  const realFetch = global.fetch;
  const gw = { started: [] as string[], paid: false };
  const json = (body: object) => new Response(JSON.stringify(body), { status: 200 });
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith(SSL)) return realFetch(input, init);
    if (url === `${SSL}/gwprocess/v4/api.php`) {
      gw.started.push(new URLSearchParams(String(init?.body)).get("total_amount")!);
      return json({ status: "SUCCESS", sessionkey: "S", GatewayPageURL: `${SSL}/EasyCheckOut/x` });
    }
    const tran_id = new URL(url).searchParams.get("tran_id")!;
    const row = {
      tran_id,
      val_id: `val-${tran_id}`,
      bank_tran_id: `bank-${tran_id}`,
      status: gw.paid ? "VALID" : "PROCESSING",
      amount: gw.started.at(-1),
      currency_amount: gw.started.at(-1),
      currency_type: "BDT",
      currency: "BDT",
      risk_level: "0",
    };
    return json({ APIConnect: "DONE", no_of_trans_found: 1, element: [row] });
  });
  return gw;
}

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    // An order is placed at today's price, and the customer has seen it (issue 1814).
    describe.each(clients.map((c) => [c.id, c] as const))("today's price: %s", (_id, client) => {
      let container: MedusaContainer;
      let store: Record<string, string>;
      let owner: Record<string, string>;
      let regionId: string;
      let salesChannelId: string;

      beforeEach(async () => {
        container = getContainer();
        resetRateLimits();
        const seeded = await seedStore(container, client);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        salesChannelId = seeded.salesChannelId;
        await seedRoles(container);
        await seedSettings(container, client);
        owner = (await staffUser(container, "owner")).headers;
      });
      afterEach(() => jest.restoreAllMocks());

      type Product = { id: string; variantId: string; title: string };
      const product = async (title: string, amount: number): Promise<Product> => {
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title,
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
        return { id: result[0]!.id, variantId: result[0]!.variants[0]!.id, title };
      };
      /** Staff change the price in Medusa admin. */
      const setPrice = async (p: Product, amount: number) => {
        const res = await api.post(
          `/admin/products/${p.id}/variants/${p.variantId}`,
          { prices: [{ currency_code: "bdt", amount }] },
          { headers: owner, ...ok },
        );
        expect(res.status).toBe(200);
      };

      /** A cart with an address in Dhaka, like one that has been at the checkout before. */
      const cartOf = async (lines: [Product, number][], headers = store) => {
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
            items: lines.map(([p, quantity]) => ({ variant_id: p.variantId, quantity })),
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(200);
        return res.data.cart.id as string;
      };
      type Item = { id: string; unit_price: number; quantity: number; variant_id: string | null };
      const read = async (cartId: string, headers = store) => {
        const { cart } = (await api.get(`/store/carts/${cartId}`, { headers })).data;
        return cart as {
          items: Item[];
          item_total: number;
          total: number;
          shipping_total: number;
          promotions: { code: string }[];
          payment_collection?: { payment_sessions: { status: string; amount: number }[] };
        };
      };
      const lineOf = async (cartId: string, p: Product, headers = store) =>
        (await read(cartId, headers)).items.find((i) => i.variant_id === p.variantId)!.id;
      /** What a checkout page rendered from the cart as it is now shows. */
      const seenNow = async (cartId: string, headers = store) => {
        const cart = await read(cartId, headers);
        return {
          items_total: cart.item_total,
          lines: Object.fromEntries(cart.items.map((i) => [i.id, i.unit_price])),
        };
      };
      const check = (cartId: string, seen?: unknown, headers = store) =>
        api.post(`/store/carts/${cartId}/prices`, { seen }, { headers, ...ok });

      const ship = async (cartId: string, code: string) => {
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const res = await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === code)!.id },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(200);
      };
      const startPayment = async (cartId: string, provider_id: string) => {
        const { data } = await api.post(
          "/store/payment-collections",
          { cart_id: cartId },
          { headers: store },
        );
        return api.post(
          `/store/payment-collections/${data.payment_collection.id}/payment-sessions`,
          { provider_id },
          { headers: store, ...ok },
        );
      };
      const complete = (cartId: string) =>
        api.post(`/store/carts/${cartId}/complete`, {}, { headers: store, ...ok });
      const orders = async () =>
        (await container.resolve(Modules.ORDER).listOrders({}, { select: ["id"] })).length;

      it("says nothing when no price changed", async () => {
        const [a, b] = [await product("Camera A", 2500), await product("Camera B", 900)];
        const cartId = await cartOf([
          [a, 1],
          [b, 3],
        ]);
        const before = await read(cartId);
        const res = await check(cartId, await seenNow(cartId));
        expect([res.status, res.data]).toEqual([200, { items_total: 5200 }]);
        expect(await read(cartId)).toEqual(before);
      });

      it.each([
        ["up", 2900],
        ["down", 2100],
      ])(
        "price %s: asks once with the old and new price, then the order has today's",
        async (_d, now) => {
          const [a, b] = [await product("Camera A", 2500), await product("Camera B", 900)];
          const cartId = await cartOf([
            [a, 2],
            [b, 1],
          ]);
          await ship(cartId, DELIVERY_DHAKA);
          const seen = await seenNow(cartId);
          await setPrice(a, now);

          const asked = await check(cartId, seen);
          expect([asked.status, asked.data]).toEqual([
            409,
            {
              type: "not_allowed",
              code: "price_changed",
              message: MESSAGE,
              changes: [
                { line_id: await lineOf(cartId, a), title: "Camera A", from: 2500, to: now },
              ],
              items_total: { from: 5900, to: 2 * now + 900 },
            },
          ]);

          // The page now shows today's prices; sending them back is the confirmation.
          const confirmed = await check(cartId, await seenNow(cartId));
          expect([confirmed.status, confirmed.data]).toEqual([200, { items_total: 2 * now + 900 }]);
          expect((await startPayment(cartId, COD_PROVIDER)).status).toBe(200);
          const placed = await complete(cartId);
          expect(placed.data.type).toBe("order");
          const { item_total, total, shipping_total } = placed.data.order;
          expect([item_total, total]).toEqual([2 * now + 900, 2 * now + 900 + shipping_total]);
        },
      );

      it("two tabs: the one that still shows the old price is asked too", async () => {
        const a = await product("Camera A", 2500);
        const cartId = await cartOf([[a, 1]]);
        const old = await seenNow(cartId);
        await setPrice(a, 2900);
        expect((await check(cartId, old)).status).toBe(409);
        expect((await check(cartId, await seenNow(cartId))).status).toBe(200);
        const second = await check(cartId, old);
        expect(second.status).toBe(409);
        expect(second.data.changes).toMatchObject([{ from: 2500, to: 2900 }]);
        // Another quantity in the other tab: no price changed, but this page's total is wrong.
        const now = await seenNow(cartId);
        await api.post(
          `/store/carts/${cartId}/line-items/${await lineOf(cartId, a)}`,
          { quantity: 2 },
          { headers: store },
        );
        const third = await check(cartId, now);
        expect(third.status).toBe(409);
        expect(third.data).toMatchObject({ changes: [], items_total: { from: 2900, to: 5800 } });
      });

      it("a price that changes again before the confirmation asks again", async () => {
        const a = await product("Camera A", 2500);
        const cartId = await cartOf([[a, 1]]);
        const first = await seenNow(cartId);
        await setPrice(a, 2900);
        expect((await check(cartId, first)).status).toBe(409);
        const second = await seenNow(cartId);
        await setPrice(a, 3300);
        const asked = await check(cartId, second);
        expect(asked.status).toBe(409);
        expect(asked.data.changes).toMatchObject([{ from: 2900, to: 3300 }]);
        expect((await check(cartId, await seenNow(cartId))).status).toBe(200);
      });

      it("a page that did not say what it showed: compared with the cart, asks once, no loop", async () => {
        const a = await product("Camera A", 2500);
        const cartId = await cartOf([[a, 1]]);
        expect((await check(cartId)).status).toBe(200);
        let price = 2500;
        for (const broken of [undefined, null, "x", 7, [], { items_total: "1" }, { lines: {} }]) {
          await setPrice(a, (price += 100));
          const asked = await check(cartId, broken);
          expect([broken, asked.status]).toEqual([broken, 409]);
          expect(asked.data.changes).toMatchObject([{ from: price - 100, to: price }]);
          expect([broken, (await check(cartId, broken)).status]).toEqual([broken, 200]);
        }
      });

      it("a coupon with a minimum goes when the new price is under it, and the answer says so", async () => {
        const a = await product("Camera A", 5000);
        const coupon = await api.post(
          "/admin/promotions",
          {
            code: "BIG10",
            type: "standard",
            status: "active",
            is_automatic: false,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
            },
            rules: [{ attribute: MIN_SPEND_ATTRIBUTE, operator: "gte", values: ["4500"] }],
          },
          { headers: owner, ...ok },
        );
        expect(coupon.status).toBe(200);
        const cartId = await cartOf([[a, 1]]);
        const applied = await api.post(
          `/store/carts/${cartId}/coupon`,
          { code: "BIG10" },
          { headers: store, ...ok },
        );
        expect(applied.status).toBe(200);
        const seen = await seenNow(cartId);
        expect(seen.items_total).toBe(4500);

        await setPrice(a, 6000);
        const up = await check(cartId, seen);
        expect(up.data.items_total).toEqual({ from: 4500, to: 5400 });
        expect(up.data).not.toHaveProperty("coupon_removed");

        const again = await seenNow(cartId);
        await setPrice(a, 4000);
        const down = await check(cartId, again);
        expect(down.status).toBe(409);
        expect(down.data).toMatchObject({
          changes: [{ from: 6000, to: 4000 }],
          items_total: { from: 5400, to: 4000 },
          coupon_removed: "BIG10",
        });
        expect((await read(cartId)).promotions).toEqual([]);
      });

      it.each(["used up in another cart", "ended"])(
        "a coupon %s between the page and the order: asked first, then the full price (cash on delivery)",
        async (how) => {
          const a = await product("Camera A", 5000);
          const day = 86_400_000;
          const campaign = await api.post(
            "/admin/campaigns",
            {
              name: "Once",
              campaign_identifier: "ONCE",
              starts_at: new Date(Date.now() - day).toISOString(),
              ends_at: new Date(Date.now() + day).toISOString(),
              budget: { type: "usage", limit: 1 },
            },
            { headers: owner, ...ok },
          );
          expect(campaign.status).toBe(200);
          const coupon = await api.post(
            "/admin/promotions",
            {
              code: "ONCE10",
              type: "standard",
              status: "active",
              is_automatic: false,
              campaign_id: campaign.data.campaign.id,
              application_method: {
                type: "percentage",
                target_type: "order",
                allocation: "across",
                value: 10,
                currency_code: "bdt",
              },
            },
            { headers: owner, ...ok },
          );
          expect(coupon.status).toBe(200);
          const withCoupon = async () => {
            const id = await cartOf([[a, 1]]);
            const applied = await api.post(
              `/store/carts/${id}/coupon`,
              { code: "ONCE10" },
              { headers: store, ...ok },
            );
            expect(applied.status).toBe(200);
            return id;
          };
          const [first, cartId] = [await withCoupon(), await withCoupon()];
          const seen = await seenNow(cartId);
          expect(seen.items_total).toBe(4500);
          // Still good: nothing to ask.
          expect((await check(cartId, seen)).status).toBe(200);

          if (how === "ended") {
            const ended = await api.post(
              `/admin/campaigns/${campaign.data.campaign.id}`,
              { ends_at: new Date(Date.now() - 1000).toISOString() },
              { headers: owner, ...ok },
            );
            expect(ended.status).toBe(200);
          } else {
            await ship(first, DELIVERY_DHAKA);
            expect((await check(first, await seenNow(first))).status).toBe(200);
            expect((await startPayment(first, COD_PROVIDER)).status).toBe(200);
            expect((await complete(first)).data.order.item_total).toBe(4500);
          }
          const before = await orders();

          const asked = await check(cartId, seen);
          expect([asked.status, asked.data]).toEqual([
            409,
            {
              type: "not_allowed",
              code: "price_changed",
              message: MESSAGE,
              changes: [],
              items_total: { from: 4500, to: 5000 },
              coupon_removed: "ONCE10",
            },
          ]);
          expect(await orders()).toBe(before);

          expect((await check(cartId, await seenNow(cartId))).status).toBe(200);
          await ship(cartId, DELIVERY_DHAKA);
          expect((await startPayment(cartId, COD_PROVIDER)).status).toBe(200);
          expect((await complete(cartId)).data.order.item_total).toBe(5000);
        },
      );

      it.each([
        ["cash on delivery", DELIVERY_DHAKA, COD_PROVIDER],
        ["pay at showroom", STORE_PICKUP, SHOWROOM_PROVIDER],
      ])(
        "%s: the coupon's last use goes to somebody else while the order is placed: refused, asked, then the full price",
        async (_n, option, provider) => {
          const a = await product("Camera A", 5000);
          const coupon = await api.post(
            "/admin/promotions",
            {
              code: "LAST10",
              type: "standard",
              status: "active",
              is_automatic: false,
              limit: 1,
              application_method: {
                type: "percentage",
                target_type: "order",
                allocation: "across",
                value: 10,
                currency_code: "bdt",
              },
            },
            { headers: owner, ...ok },
          );
          expect(coupon.status).toBe(200);
          /** Checked, with its payment chosen: only the order itself is left. */
          const ready = async () => {
            const id = await cartOf([[a, 1]]);
            const applied = await api.post(
              `/store/carts/${id}/coupon`,
              { code: "LAST10" },
              { headers: store, ...ok },
            );
            expect(applied.status).toBe(200);
            await ship(id, option);
            expect((await check(id, await seenNow(id))).status).toBe(200);
            expect((await startPayment(id, provider)).status).toBe(200);
            return id;
          };
          const [first, cartId] = [await ready(), await ready()];
          const seen = await seenNow(cartId);
          expect((await complete(first)).data.order.item_total).toBe(4500);

          const refused = await complete(cartId);
          expect([refused.status, refused.data.message]).toEqual([
            400,
            "Promotion usage exceeds the limit.",
          ]);
          expect(await orders()).toBe(1);
          expect(await read(cartId)).toHaveProperty("completed_at", null);

          const asked = await check(cartId, seen);
          expect(asked.status).toBe(409);
          expect(asked.data).toMatchObject({
            items_total: { from: 4500, to: 5000 },
            coupon_removed: "LAST10",
          });
          expect((await read(cartId)).item_total).toBe(5000);
          // Pressed again with the old total still on the page: asked again.
          expect((await check(cartId, seen)).status).toBe(409);
          expect(await orders()).toBe(1);

          expect((await check(cartId, await seenNow(cartId))).status).toBe(200);
          expect((await startPayment(cartId, provider)).status).toBe(200);
          expect((await complete(cartId)).data.order.item_total).toBe(5000);
        },
      );

      it.each([
        ["cash on delivery", DELIVERY_DHAKA, COD_PROVIDER],
        ["pay at showroom", STORE_PICKUP, SHOWROOM_PROVIDER],
      ])(
        "%s without the check: neither the payment nor the order goes through",
        async (_n, option, provider) => {
          const a = await product("Camera A", 2500);
          const cartId = await cartOf([[a, 1]]);
          await ship(cartId, option);
          await setPrice(a, 2900);
          const body = { type: "not_allowed", code: "price_changed", message: MESSAGE };
          const refused = await startPayment(cartId, provider);
          expect([refused.status, refused.data]).toEqual([
            409,
            {
              ...body,
              changes: [
                { line_id: await lineOf(cartId, a), title: "Camera A", from: 2500, to: 2900 },
              ],
            },
          ]);

          const seen = await seenNow(cartId);
          expect((await check(cartId, seen)).status).toBe(409);
          expect((await startPayment(cartId, provider)).status).toBe(200);
          // It changes once more between the payment's start and the order.
          await setPrice(a, 3300);
          const late = await complete(cartId);
          expect([late.status, late.data]).toEqual([409, body]);
          expect(await orders()).toBe(0);

          expect((await check(cartId, await seenNow(cartId))).status).toBe(409);
          expect((await startPayment(cartId, provider)).status).toBe(200);
          const placed = await complete(cartId);
          expect(placed.data.order.item_total).toBe(3300);
          // Sent twice, after yet another price: the same order, unchanged.
          await setPrice(a, 9900);
          const twice = await complete(cartId);
          expect(twice.data.order).toMatchObject({ id: placed.data.order.id, item_total: 3300 });
          expect((await check(cartId, seen)).data.code).toBe("no_open_cart");
        },
      );

      it("online payment: starts for today's total; a started one keeps its amount and is not taken twice", async () => {
        const gw = mockGateway();
        const on = await api.post(
          "/admin/integrations/sslcommerz",
          {
            values: {
              enabled: "on",
              mode: "sandbox",
              store_id: fake("store"),
              store_password: fake("storepw"),
            },
          },
          { headers: owner, ...ok },
        );
        expect(on.status).toBe(200);
        const a = await product("Camera A", 2500);
        const cartId = await cartOf([[a, 1]]);
        await ship(cartId, DELIVERY_DHAKA);
        const seen = await seenNow(cartId);
        await setPrice(a, 2900);

        expect((await startPayment(cartId, SSL_PROVIDER)).data.code).toBe("price_changed");
        expect(gw.started).toEqual([]);

        expect((await check(cartId, seen)).status).toBe(409);
        expect((await startPayment(cartId, SSL_PROVIDER)).status).toBe(200);
        const { total } = await read(cartId);
        expect(gw.started.map(Number)).toEqual([total]);

        // The price goes up while the customer is on the gateway's page: they pay what it said.
        await setPrice(a, 3300);
        gw.paid = true;
        const placed = await complete(cartId);
        expect(placed.data.type).toBe("order");
        expect(placed.data.order).toMatchObject({ item_total: 2900, total });
        expect(gw.started).toHaveLength(1);
      });

      it("a cart whose money is already taken is not priced again", async () => {
        const a = await product("Camera A", 2500);
        const cartId = await cartOf([[a, 1]]);
        await ship(cartId, DELIVERY_DHAKA);
        expect((await startPayment(cartId, COD_PROVIDER)).status).toBe(200);
        const payments = container.resolve(Modules.PAYMENT);
        const [session] = await payments.listPaymentSessions({});
        await payments.updatePaymentSession({
          id: session!.id,
          data: {},
          currency_code: "bdt",
          amount: session!.amount,
          status: "authorized",
        } as never);
        const pg = container.resolve("__pg_connection__");
        await pg("payment_session")
          .where({ id: session!.id })
          .update({ provider_id: SSL_PROVIDER });
        await setPrice(a, 2900);
        const res = await check(cartId, await seenNow(cartId));
        expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
        expect((await read(cartId)).items[0]!.unit_price).toBe(2500);
      });

      it("prices meant to differ stay: a customer group, a running price list, a quantity price", async () => {
        const customer = await newCustomer(api, store, "dealer@example.test");
        const customers = container.resolve(Modules.CUSTOMER);
        const [group] = await customers.createCustomerGroups([{ name: "Dealers" }]);
        const [row] = await customers.listCustomers({ email: "dealer@example.test" });
        await customers.addCustomerToGroup({
          customer_id: row!.id,
          customer_group_id: group!.id,
        });
        const [a, b, c] = [
          await product("Dealer camera", 2500),
          await product("Deal camera", 4000),
          await product("Box of cable", 1000),
        ];
        const list = (p: Product, amount: number, over: object) => ({
          title: p.title,
          description: p.title,
          status: "active" as const,
          prices: [{ variant_id: p.variantId, currency_code: "bdt", amount, ...over }],
        });
        await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              { ...list(a, 2200, {}), rules: { "customer.groups.id": [group!.id] } },
              {
                ...list(b, 3000, {}),
                type: "sale",
                starts_at: new Date(Date.now() - 3_600_000).toISOString(),
                ends_at: new Date(Date.now() + 3_600_000).toISOString(),
              },
              list(c, 900, { min_quantity: 5 }),
            ] as never,
          },
        });
        const cartId = await cartOf(
          [
            [a, 1],
            [b, 1],
            [c, 5],
          ],
          customer.headers,
        );
        const seen = await seenNow(cartId, customer.headers);
        expect(seen.items_total).toBe(2200 + 3000 + 4500);
        const same = await check(cartId, seen, customer.headers);
        expect([same.status, same.data]).toEqual([200, { items_total: 9700 }]);

        // The deal is over: its price is not promised any longer, and the customer is asked.
        const pricing = container.resolve(Modules.PRICING);
        const lists = await pricing.listPriceLists({}, { select: ["id", "title"] });
        await pricing.updatePriceLists([
          {
            id: lists.find((l) => l.title === "Deal camera")!.id,
            ends_at: new Date(Date.now() - 1000).toISOString(),
          },
        ]);
        const over = await check(cartId, seen, customer.headers);
        expect(over.status).toBe(409);
        expect(over.data.changes).toMatchObject([{ title: "Deal camera", from: 3000, to: 4000 }]);
        // Nothing about how the price is made: no list, group or cost.
        expect(Object.keys(over.data.changes[0]).sort()).toEqual([
          "from",
          "line_id",
          "title",
          "to",
        ]);
        expect(JSON.stringify(over.data)).not.toMatch(/Dealers|cost|price_list|plist/i);
      });

      it("products no longer sold, without a price or on call are all named; nothing changes", async () => {
        const [good, draft, none, call] = [
          await product("Good camera", 2500),
          await product("Old camera", 1500),
          await product("Unpriced camera", 1200),
          await product("Call camera", 9000),
        ];
        const cartId = await cartOf([
          [good, 1],
          [draft, 1],
          [none, 1],
          [call, 1],
        ]);
        const seen = await seenNow(cartId);
        await container
          .resolve(Modules.PRODUCT)
          .updateProducts(draft.id, { status: ProductStatus.DRAFT });
        const cleared = await api.post(
          `/admin/products/${none.id}/variants/${none.variantId}`,
          { prices: [] },
          { headers: owner, ...ok },
        );
        expect(cleared.status).toBe(200);
        await container
          .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
          .createVariantPriceInfos([{ variant_id: call.variantId, call_for_price: true }]);
        await setPrice(good, 2900);

        const res = await check(cartId, seen);
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "lines_unavailable", message: GONE });
        expect(res.data.lines.map((l: { title: string }) => l.title).sort()).toEqual([
          "Call camera",
          "Old camera",
          "Unpriced camera",
        ]);
        expect(await seenNow(cartId)).toEqual(seen);
      });

      it("when prices cannot be read nothing is changed and no order is placed", async () => {
        const a = await product("Camera A", 2500);
        const cartId = await cartOf([[a, 1]]);
        await ship(cartId, DELIVERY_DHAKA);
        expect((await startPayment(cartId, COD_PROVIDER)).status).toBe(200);
        const seen = await seenNow(cartId);
        const pricing = container.resolve(Modules.PRICING);
        const spy = jest.spyOn(pricing, "calculatePrices").mockRejectedValue(new Error("down"));
        expect((await check(cartId, seen)).status).toBe(500);
        expect((await startPayment(cartId, COD_PROVIDER)).status).toBe(500);
        expect((await complete(cartId)).status).toBe(500);
        expect(await orders()).toBe(0);
        spy.mockRestore();
        expect((await complete(cartId)).data.type).toBe("order");
      });

      it("only the cart's own customer may ask; an unknown cart is 404", async () => {
        const a = await product("Camera A", 2500);
        const one = await newCustomer(api, store, "one@example.test");
        const cartId = await cartOf([[a, 1]], one.headers);
        await setPrice(a, 2900);
        const other = await check(cartId);
        expect([other.status, other.data.code]).toEqual([409, "cart_not_yours"]);
        expect((await read(cartId, one.headers)).items[0]!.unit_price).toBe(2500);
        const unknown = await check("cart_unknown");
        expect([unknown.status, unknown.data.code]).toEqual([404, "no_open_cart"]);
      });
    });
  },
});
