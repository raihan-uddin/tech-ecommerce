import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { COD_PROVIDER, DELIVERY_DHAKA, STORE_PICKUP, seedStore } from "../../src/lib/seed-store";
import { staffUser } from "../helpers/staff";
import {
  SSL_PROVIDER,
  BKASH_PROVIDER,
  SSL_KEYS,
  BKASH_KEYS,
  clients,
  onlinePaymentShop,
  type OnlinePaymentShop,
} from "../helpers/online-payments";

jest.setTimeout(180 * 1000);

// The fee of an online payment
// Both gateways are mocks (helpers/online-payments.ts): no request leaves the test.

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payments: fee", () => {
      const shop = onlinePaymentShop({ api, getContainer });
      const { switchOn, openCart, orderPayment, cod, bkash } = shop;
      let container: MedusaContainer;
      let gw: OnlinePaymentShop["gw"];
      let owner: OnlinePaymentShop["owner"];
      beforeEach(() => {
        ({ container, gw, owner } = shop.now());
      });

      describe("online-payment fee (issue 494)", () => {
        const NAMES: Record<string, { en: string; bn: string }> = {
          cod: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" },
          showroom: { en: "Pay at showroom", bn: "শোরুমে পেমেন্ট" },
          sslcommerz: { en: "Card, mobile banking or net banking", bn: "" },
          bkash: { en: "bKash", bn: "bKash" },
        };
        const rules = (fees: Record<string, unknown>) => ({
          methods: Object.keys(NAMES).map((code) => ({
            code,
            name: NAMES[code],
            min_order: null,
            max_order: null,
            districts: [],
            fee_percent: fees[code] ?? 0,
          })),
        });
        const setFees = (fees: Record<string, unknown>, headers: object = owner) =>
          api.post(
            "/admin/settings/payments",
            { value: rules(fees) },
            { headers, validateStatus: () => true },
          );
        const fee = (base: number, percent: number) => Math.ceil((base * percent) / 100);
        const query = () => container.resolve(ContainerRegistrationKeys.QUERY);
        const cartRow = async (cartId: string) => {
          const { data } = await query().graph({
            entity: "cart",
            fields: [
              "total",
              "item_total",
              "shipping_total",
              "items.id",
              "items.title",
              "items.variant_id",
              "items.unit_price",
              "items.quantity",
              "items.metadata",
              "payment_collection.amount",
            ],
            filters: { id: cartId },
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const c = data[0] as any;
          const feeLines = (c.items as { metadata?: { payment_fee?: unknown } | null }[]).filter(
            (i) => i.metadata?.payment_fee,
          );
          return {
            total: Number(c.total),
            shipping: Number(c.shipping_total),
            collection: Number(c.payment_collection?.amount),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items: c.items as any[],
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            fee: feeLines.reduce((n: number, i: any) => n + Number(i.unit_price) * i.quantity, 0),
            feeLines: feeLines.length,
          };
        };
        const storeHeaders = async () => ({
          "x-publishable-api-key": (await seedStore(container, clients[0]!)).publishableKey,
        });

        it("settings: Owner sets a percent per online method; audited; Manager refused; bad values refused", async () => {
          await seedStore(container, clients[0]!);
          const saved = await setFees({ bkash: 1.5, sslcommerz: 2 });
          expect(saved.status).toBe(200);
          expect(
            (saved.data.value.methods as { code: string; fee_percent: number }[]).map((m) => [
              m.code,
              m.fee_percent,
            ]),
          ).toEqual([
            ["cod", 0],
            ["showroom", 0],
            ["sslcommerz", 2],
            ["bkash", 1.5],
          ]);
          const [entry] = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "settings.payments.update" });
          expect(entry?.after).toMatchObject({
            methods: expect.arrayContaining([
              expect.objectContaining({ code: "bkash", fee_percent: 1.5 }),
            ]),
          });

          const manager = (await staffUser(container, "manager")).headers;
          expect((await setFees({ bkash: 5 }, manager)).status).toBe(403);
          for (const bad of [{ bkash: 10.5 }, { bkash: -1 }, { bkash: 1.234 }, { cod: 1 }]) {
            expect([bad, (await setFees(bad)).status]).toEqual([bad, 400]);
          }
          // Nothing changed by the refused saves.
          const now = await api.get("/admin/settings/payments", { headers: owner });
          expect(
            (now.data.value.methods as { code: string; fee_percent: number }[]).find(
              (m) => m.code === "bkash",
            )?.fee_percent,
          ).toBe(1.5);
        });

        it("bKash: the session, the gateway and the order carry items + delivery + fee; COD carries none", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          expect(before.feeLines).toBe(0);
          expect((await cart.methods()).payment_methods).toEqual([
            cod,
            { ...bkash, fee_percent: 2 },
          ]);

          // The shopper cannot choose the amount: data is shown on the gateway page only.
          expect((await cart.startPayment(BKASH_PROVIDER, { amount: "1.00" })).status).toBe(200);
          const withFee = await cartRow(cart.cartId);
          const expected = before.total + fee(before.total, 2);
          expect(withFee.fee).toBe(fee(before.total, 2));
          expect(withFee.feeLines).toBe(1);
          expect(withFee.total).toBe(expected);
          expect(withFee.collection).toBe(expected);
          expect(withFee.shipping).toBe(before.shipping);
          const create = gw.requests.find((r) => r.url.endsWith("/payment/create"))!;
          expect(JSON.parse(create.body).amount).toBe(expected.toFixed(2));
          expect((await cart.session()).data.amount).toBe(expected.toFixed(2));
          // The fee never counts as items for the min/max rules or the list.
          expect((await cart.methods()).payment_methods).toEqual([
            cod,
            { ...bkash, fee_percent: 2 },
          ]);

          // Cancelled and switched to cash on delivery: no fee.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          const codCart = await cartRow(cart.cartId);
          expect(codCart.feeLines).toBe(0);
          expect(codCart.total).toBe(before.total);
          expect(codCart.collection).toBe(before.total);

          // Back to bKash and paid: the order total includes the fee, as one line that is no
          // product (no variant, nothing to ship).
          await cart.startPayment(BKASH_PROVIDER);
          const paymentId = [...gw.bkash.keys()].at(-1)!;
          gw.bkash.get(paymentId)!.approved = true;
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const { data: orders } = await query().graph({
            entity: "order",
            fields: [
              "total",
              "shipping_total",
              "items.variant_id",
              "items.unit_price",
              "items.requires_shipping",
              "items.metadata",
            ],
            filters: { id: done.order!.id },
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const order = orders[0] as any;
          expect(Number(order.total)).toBe(expected);
          expect(Number(order.shipping_total)).toBe(before.shipping);
          const feeItem = order.items.find(
            (i: { metadata?: { payment_fee?: unknown } }) => i.metadata?.payment_fee,
          );
          expect(feeItem).toMatchObject({
            variant_id: null,
            requires_shipping: false,
            metadata: { payment_fee: { code: "bkash", percent: 2 } },
          });
          expect(Number(feeItem.unit_price)).toBe(fee(before.total, 2));
          const payments = await orderPayment(done.order!.id);
          expect(payments[0]).toMatchObject({ provider_id: BKASH_PROVIDER, amount: expected });
        });

        it("a failed payment with a fee that was paid after all: one order with its fee (issue 2101)", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          expect((await setFees({ sslcommerz: 2 })).status).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          const { ref, amount } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "FAILED", amount: amount! }]);
          expect((await cart.complete()).type).toBe("refused");
          gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
          for (const next of [COD_PROVIDER, SSL_PROVIDER]) {
            expect((await cart.startPayment(next)).status).toBe(409);
          }
          expect((await cartRow(cart.cartId)).fee).toBe(fee(before.total, 2));
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0].amount).toBe(before.total + fee(before.total, 2));
        });

        it("the fee is the same however the path is written", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          const id = cart.collectionId;
          for (const path of [
            `/store/Payment-Collections/${id}/payment-sessions`,
            `/store/payment-collections/${id.replace("_", "%5F")}/payment-sessions/`,
          ]) {
            expect(await cart.cancel()).toBe("cancelled");
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect((await cartRow(cart.cartId)).feeLines).toBe(0);
            const res = await api.post(
              path,
              { provider_id: BKASH_PROVIDER },
              { headers: cart.headers },
            );
            expect(res.status).toBe(200);
            const after = await cartRow(cart.cartId);
            expect([path, after.feeLines, after.fee]).toEqual([path, 1, fee(before.total, 2)]);
            expect((await cart.session()).data.amount).toBe(after.total.toFixed(2));
          }
        });

        it("SSLCOMMERZ: the fee follows items, delivery and the method; 0 % adds nothing", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          expect((await setFees({ sslcommerz: 2.5 })).status).toBe(200);
          const cart = await openCart();
          const headers = await storeHeaders();
          const base1 = (await cartRow(cart.cartId)).total;
          await cart.startPayment(SSL_PROVIDER);
          expect((await cartRow(cart.cartId)).fee).toBe(fee(base1, 2.5));
          let init = new URLSearchParams(gw.requests.at(-1)!.body);
          expect(init.get("total_amount")).toBe((base1 + fee(base1, 2.5)).toFixed(2));

          // Items change: the fee comes back on the next session, worked out on the new total.
          expect(await cart.cancel()).toBe("cancelled");
          const line = (await cartRow(cart.cartId)).items.find((i) => i.variant_id)!;
          await api.post(
            `/store/carts/${cart.cartId}/line-items/${line.id}`,
            { quantity: 2 },
            { headers },
          );
          const changed = await cartRow(cart.cartId);
          expect(changed.feeLines).toBe(0);
          expect(changed.collection).toBe(changed.total);
          await cart.startPayment(SSL_PROVIDER);
          const base2 = changed.total;
          expect(base2).toBeGreaterThan(base1);
          expect((await cartRow(cart.cartId)).total).toBe(base2 + fee(base2, 2.5));

          // Delivery changes: the same.
          expect(await cart.cancel()).toBe("cancelled");
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await api.post(
            `/store/carts/${cart.cartId}/shipping-methods`,
            { option_id: options.find((o) => o.type.code === STORE_PICKUP)!.id },
            { headers },
          );
          const pickup = await cartRow(cart.cartId);
          expect(pickup.feeLines).toBe(0);
          await cart.startPayment(SSL_PROVIDER);
          expect((await cartRow(cart.cartId)).total).toBe(pickup.total + fee(pickup.total, 2.5));
          init = new URLSearchParams(gw.requests.at(-1)!.body);
          expect(init.get("total_amount")).toBe((pickup.total + fee(pickup.total, 2.5)).toFixed(2));

          // Fee set to 0: the session is opened for the cart total as before.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await setFees({ sslcommerz: 0 })).status).toBe(200);
          await cart.startPayment(SSL_PROVIDER);
          const none = await cartRow(cart.cartId);
          expect(none.feeLines).toBe(0);
          expect(none.total).toBe(pickup.total);
          init = new URLSearchParams(gw.requests.at(-1)!.body);
          expect(init.get("total_amount")).toBe(pickup.total.toFixed(2));
          expect((await cart.session()).data.amount).toBe(pickup.total.toFixed(2));
        });

        it("free delivery is decided on the items before the fee", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 10 })).status).toBe(200);
          // Items ৳5,000: below a ৳5,100 threshold, while items + a 10 % fee would pass it.
          expect(
            (
              await api.post(
                "/admin/settings/delivery",
                { value: { free_over: 5100 } },
                {
                  headers: owner,
                },
              )
            ).status,
          ).toBe(200);
          const cart = await openCart();
          const before = await cartRow(cart.cartId);
          expect(before.shipping).toBeGreaterThan(0);
          await cart.startPayment(BKASH_PROVIDER);
          const after = await cartRow(cart.cartId);
          expect(after.shipping).toBe(before.shipping);
          expect(after.total).toBe(before.total + fee(before.total, 10));
          // The payment fails (its fee stays until the cart changes); choosing the delivery again
          // with the fee still on the cart: the refresh drops the
          // fee before delivery is priced again, so delivery stays charged. (Medusa's option
          // list prices the cart as it is: the storefront drops a fee a failed payment left
          // before it shows delivery again.)
          expect((await cart.complete()).type).toBe("refused");
          expect((await cartRow(cart.cartId)).feeLines).toBe(1);
          const options = await container
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await api.post(
            `/store/carts/${cart.cartId}/shipping-methods`,
            { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
            { headers: await storeHeaders() },
          );
          const again = await cartRow(cart.cartId);
          expect(again.feeLines).toBe(0);
          expect(again.shipping).toBe(before.shipping);
          await cart.startPayment(BKASH_PROVIDER);
          gw.bkash.get([...gw.bkash.keys()].at(-1)!)!.approved = true;
          const done = await cart.complete();
          const { data } = await query().graph({
            entity: "order",
            fields: ["total", "shipping_total"],
            filters: { id: done.order!.id },
          });
          expect(Number((data[0] as { shipping_total: number }).shipping_total)).toBe(
            before.shipping,
          );
          expect(Number((data[0] as { total: number }).total)).toBe(
            before.total + fee(before.total, 10),
          );
        });

        it("a coupon (issue 912): the fee is a percent of the discounted total, and a coupon change drops it until the next session", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const promo = await api.post(
            "/admin/promotions",
            {
              code: "SAVE10",
              type: "standard",
              status: "active",
              application_method: {
                type: "percentage",
                target_type: "order",
                allocation: "across",
                value: 10,
                currency_code: "bdt",
              },
            },
            { headers: owner, validateStatus: () => true },
          );
          expect(promo.status).toBe(200);
          const cart = await openCart();
          const headers = await storeHeaders();
          const coupon = `/store/carts/${cart.cartId}/coupon`;
          const full = await cartRow(cart.cartId);
          const items = full.total - full.shipping;
          const discounted = full.total - items / 10;

          // A session is open at full price, with its fee line on the cart.
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cartRow(cart.cartId)).total).toBe(full.total + fee(full.total, 2));

          // The coupon goes on: the old fee is gone and the collection is the discounted total.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await api.post(coupon, { code: "SAVE10" }, { headers })).status).toBe(200);
          const withCoupon = await cartRow(cart.cartId);
          expect(withCoupon.feeLines).toBe(0);
          expect(withCoupon.total).toBe(discounted);
          expect(withCoupon.collection).toBe(discounted);
          expect(withCoupon.shipping).toBe(full.shipping);

          // The next session: fee on items after the coupon + delivery; the fee itself is
          // never discounted.
          await cart.startPayment(BKASH_PROVIDER);
          const paying = await cartRow(cart.cartId);
          expect(paying.fee).toBe(fee(discounted, 2));
          expect(paying.total).toBe(discounted + fee(discounted, 2));
          expect(paying.collection).toBe(paying.total);
          expect((await cart.session()).data.amount).toBe(paying.total.toFixed(2));

          // The coupon comes off: again no stale fee, and the full total.
          expect(await cart.cancel()).toBe("cancelled");
          expect((await api.delete(coupon, { headers })).status).toBe(200);
          const without = await cartRow(cart.cartId);
          expect(without.feeLines).toBe(0);
          expect(without.total).toBe(full.total);
          expect(without.collection).toBe(full.total);

          // Applied again and paid: the order carries the discount and the fee on what is paid.
          expect((await api.post(coupon, { code: "SAVE10" }, { headers })).status).toBe(200);
          await cart.startPayment(BKASH_PROVIDER);
          gw.bkash.get([...gw.bkash.keys()].at(-1)!)!.approved = true;
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const { data } = await query().graph({
            entity: "order",
            fields: ["total", "discount_total"],
            filters: { id: done.order!.id },
          });
          const order = data[0] as { total: number; discount_total: number };
          expect(Number(order.discount_total)).toBe(items / 10);
          expect(Number(order.total)).toBe(discounted + fee(discounted, 2));
        });

        it("a cancelled payment takes its fee off the cart (issue 1887)", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const { total } = await cartRow(cart.cartId);
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cartRow(cart.cartId)).total).toBe(total + fee(total, 2));
          expect(await cart.cancel()).toBe("cancelled");
          expect(await cartRow(cart.cartId)).toMatchObject({ total, feeLines: 0 });
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cartRow(cart.cartId)).collection).toBe(total);
          expect((await cart.complete()).type).toBe("order");
          expect(await cart.cancel()).toBe("ordered");
        });

        it("the shopper cannot change or add a fee line", async () => {
          await switchOn("bkash", BKASH_KEYS);
          expect((await setFees({ bkash: 2 })).status).toBe(200);
          const cart = await openCart();
          const headers = await storeHeaders();
          await cart.startPayment(BKASH_PROVIDER);
          // The payment failed, so the cart can be changed; its fee line is still there.
          expect((await cart.complete()).type).toBe("refused");
          const row = await cartRow(cart.cartId);
          const feeLine = row.items.find((i) => i.metadata?.payment_fee)!;
          for (const update of [{ quantity: 5 }, { quantity: 1, metadata: {} }]) {
            const res = await api.post(
              `/store/carts/${cart.cartId}/line-items/${feeLine.id}`,
              update,
              { headers, validateStatus: () => true },
            );
            expect(res.status).toBeGreaterThanOrEqual(400);
          }
          expect((await cartRow(cart.cartId)).fee).toBe(row.fee);
          // A line without a variant (or with a price) cannot be added from the Store API.
          const add = await api.post(
            `/store/carts/${cart.cartId}/line-items`,
            {
              quantity: 1,
              unit_price: 1,
              title: "Payment fee",
              metadata: { payment_fee: { code: "bkash", percent: 0 } },
            },
            { headers, validateStatus: () => true },
          );
          expect(add.status).toBe(400);
          // Deleting it only drops the fee until the next session puts it back.
          await api.delete(`/store/carts/${cart.cartId}/line-items/${feeLine.id}`, { headers });
          expect((await cartRow(cart.cartId)).feeLines).toBe(0);
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cartRow(cart.cartId)).fee).toBe(row.fee);
          // A cash-on-delivery cart can never complete with a fee on it (backstop).
          const cartModule = container.resolve(Modules.CART);
          expect(await cart.cancel()).toBe("cancelled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          await cartModule.addLineItems([
            {
              cart_id: cart.cartId,
              title: "Payment fee",
              quantity: 1,
              unit_price: 50,
              is_custom_price: true,
              requires_shipping: false,
              metadata: { payment_fee: { code: "bkash", percent: 1 } },
            },
          ]);
          expect((await cart.complete()).type).toBe("refused");
        });
      });
    });
  },
});
