import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { inTurn } from "../../src/lib/cart-owner";
import { recordAudit } from "../../src/lib/audit/record";
import { reopenFailedPayment } from "../../src/lib/payments/failed-payment";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { newCustomer } from "../helpers/customer";
import { whileAuditRefused } from "../helpers/refused-audit";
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

// A payment that the gateway called failed and that is paid after all
// Both gateways are mocks (helpers/online-payments.ts): no request leaves the test.

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payments: failed, then paid", () => {
      const shop = onlinePaymentShop({ api, getContainer });
      const { save, switchOn, openCart, orderPayment, ipn, orderOf, sleep, paidOrder } = shop;
      let container: MedusaContainer;
      let gw: OnlinePaymentShop["gw"];
      beforeEach(() => {
        ({ container, gw } = shop.now());
      });

      describe("a payment that failed is asked about once more (issue 2101)", () => {
        const PROVIDERS = { sslcommerz: SSL_PROVIDER, bkash: BKASH_PROVIDER };
        type Gateway = keyof typeof PROVIDERS;
        const both = ["sslcommerz", "bkash"] as const;

        /** A cart whose payment the gateway called failed; `pay`: paid on its page after all. */
        async function failed(gateway: Gateway, signedIn: { authorization?: string } = {}) {
          await switchOn(gateway, gateway === "bkash" ? BKASH_KEYS : SSL_KEYS);
          const cart = await openCart(DELIVERY_DHAKA, clients[0]!, signedIn);
          expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
          const { data } = await cart.session();
          if (gateway === "sslcommerz") {
            gw.sslRows.set(data.ref!, [{ status: "FAILED", amount: data.amount! }]);
          }
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          const pay = () => {
            if (gateway === "bkash") gw.bkash.get(data.payment_id!)!.approved = true;
            else gw.sslRows.set(data.ref!, [{ status: "VALID", amount: data.amount! }]);
          };
          return { ...cart, pay };
        }

        it("the reason is kept with the payment, and is the new one's own (issue 2267)", async () => {
          const cart = await failed("sslcommerz");
          expect((await cart.session()).data.failed_reason).toBe("failed");
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
          const { data } = await cart.session();
          expect(data.failed_reason).toBeUndefined();
          gw.sslRows.set(data.ref!, [{ status: "CANCELLED", amount: data.amount! }]);
          expect((await cart.complete()).type).toBe("refused");
          expect(await cart.session()).toMatchObject({
            status: "error",
            data: { failed_reason: "cancelled" },
          });
          // As the storefront reads it.
          const read = await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
          expect(read.data.cart.payment_collection.payment_sessions[0].data).toEqual({
            failed_reason: "cancelled",
          });
          expect((await failed("bkash").then((c) => c.session())).data.failed_reason).toBeNull();
        });

        it.each(both)("%s, paid: one order with one captured payment", async (gateway) => {
          const cart = await failed(gateway);
          cart.pay();
          const done = await cart.complete();
          expect(done.type).toBe("order");
          expect((await cart.complete()).order!.id).toBe(done.order!.id);
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0].captured_at).toBeTruthy();
        });

        it.each(both)(
          "%s, no answer: the payment is open, not failed, and the next answer settles it",
          async (gateway) => {
            const cart = await failed(gateway);
            gw.down = true;
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("pending");
            expect(await cart.ask()).toBe("unknown");
            gw.down = false;
            // Nobody pays twice meanwhile.
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("error");
            cart.pay();
            expect((await cart.complete()).type).toBe("order");
            // bKash refused to take the money once: it was only asked after that.
            for (const p of gw.bkash.values()) expect(p.executed).toBe(1);
          },
        );

        it.each(both)("%s, still failed: no order, and every method is free", async (gateway) => {
          const cart = await failed(gateway);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          // Cash is chosen: the old payment is not opened next to it.
          expect(await reopenFailedPayment(container, cart.cartId)).toBe(false);
          expect((await cart.complete()).type).toBe("order");
        });

        const starts = () =>
          gw.requests.filter((r) => /api\.php$|payment\/create$/.test(r.url)).length;

        it.each(
          both.flatMap((gateway) =>
            [SSL_PROVIDER, BKASH_PROVIDER, COD_PROVIDER].map((next) => [gateway, next] as const),
          ),
        )("%s, paid: %s does not start, and the cart becomes one order", async (gateway, next) => {
          const cart = await failed(gateway);
          const other = gateway === "bkash" ? "sslcommerz" : "bkash";
          const keys = other === "bkash" ? BKASH_KEYS : SSL_KEYS;
          expect((await save(other, { enabled: "on", mode: "sandbox", ...keys })).status).toBe(200);
          cart.pay();
          const before = starts();
          const res = await cart.startPayment(next);
          expect([res.status, res.data.code]).toEqual([409, "cart_payment_open"]);
          expect(starts()).toBe(before);
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0]).toMatchObject({ provider_id: PROVIDERS[gateway] });
          expect(payments[0].captured_at).toBeTruthy();
        });

        it.each(both)(
          "%s, paid: the return and a new start at the same moment make one order, one payment",
          async (gateway) => {
            // Before (a minus), with or after the return.
            for (const ms of [-60, -10, 0, 10, 60, 250]) {
              const cart = await failed(gateway);
              cart.pay();
              const before = starts();
              const later = async <T>(wait: number, send: () => Promise<T>): Promise<T> => {
                await new Promise((r) => setTimeout(r, Math.max(0, wait)));
                return send();
              };
              const [done, start] = await Promise.all([
                later(-ms, () => cart.complete()),
                later<{ status: number; data: { code?: string } }>(ms, () =>
                  cart.startPayment(PROVIDERS[gateway]),
                ),
              ]);
              expect([start.status, start.data.code]).toEqual([
                409,
                expect.stringMatching(/^cart_(payment_open|paying)$/),
              ]);
              expect(done.type).toBe("order");
              expect(starts()).toBe(before);
              const payments = await orderPayment(done.order!.id);
              expect(payments).toHaveLength(1);
              expect(payments[0].captured_at).toBeTruthy();
            }
          },
        );

        it.each(both)("%s, no answer: nothing else starts", async (gateway) => {
          const cart = await failed(gateway);
          gw.down = true;
          const before = starts();
          for (const next of [PROVIDERS[gateway], COD_PROVIDER]) {
            expect((await cart.startPayment(next)).status).toBe(409);
          }
          expect(starts()).toBe(before);
          expect((await cart.session()).status).toBe("pending");
        });

        it.each(both)("%s, still failed: it can be paid again", async (gateway) => {
          const cart = await failed(gateway);
          const { id } = await cart.session();
          expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
          expect((await cart.session()).id).not.toBe(id);
        });

        it.each(both)("%s: checkout asks about it before anything is shown", async (gateway) => {
          const cart = await failed(gateway);
          await cart.ask();
          expect((await cart.session()).status).toBe("error");
          cart.pay();
          expect(await cart.ask()).toBe("settled");
          expect((await cart.session()).status).toBe("pending");
          expect((await cart.complete()).type).toBe("order");
        });

        describe("the payment needs the shop's check: money came, but another amount (issue 2267)", () => {
          /** A cart whose payment arrived with another amount, as the shopper comes back from it. */
          async function otherAmount(gateway: Gateway) {
            await switchOn(gateway, gateway === "bkash" ? BKASH_KEYS : SSL_KEYS);
            const cart = await openCart();
            expect((await cart.startPayment(PROVIDERS[gateway])).status).toBe(200);
            const { id, data } = await cart.session();
            if (gateway === "bkash") {
              Object.assign(gw.bkash.get(data.payment_id!)!, { approved: true, amount: "10.00" });
            } else gw.sslRows.set(data.ref!, [{ status: "VALID", amount: "10.00" }]);
            expect((await cart.complete()).type).toBe("refused");
            expect(await cart.session()).toMatchObject({
              status: "error",
              data: { mismatch: true },
            });
            return { ...cart, paymentId: id };
          }
          const entries = (action: string) =>
            container
              .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
              .listAuditEntries({ action: `payment.${action}` });

          it.each(both)("%s: the storefront can tell it from a failed one", async (gateway) => {
            const cart = await otherAmount(gateway);
            const read = await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
            expect(read.data.cart.payment_collection.payment_sessions[0].data).toEqual({
              needs_check: true,
            });
            expect(await cart.ask()).toBe("held");
          });

          it.each(
            both.flatMap((gateway) =>
              (["complete", "ask"] as const).map((by) => [gateway, by] as const),
            ),
          )("%s, failed first: %s saves it as one to check", async (gateway, by) => {
            const cart = await failed(gateway);
            const { id, data } = await cart.session();
            expect(data.mismatch).not.toBe(true);
            if (gateway === "bkash") {
              Object.assign(gw.bkash.get(data.payment_id!)!, { approved: true, amount: "10.00" });
            } else gw.sslRows.set(data.ref!, [{ status: "VALID", amount: "10.00" }]);
            if (by === "complete") expect((await cart.complete()).type).toBe("refused");
            else expect(await cart.ask()).toBe("held");
            // The return page and checkout read this: they must not send the shopper to each other.
            const read = await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
            expect(read.data.cart.payment_collection.payment_sessions[0].data).toEqual({
              needs_check: true,
            });
            expect(await cart.session()).toMatchObject({
              id,
              status: "error",
              data: { mismatch: true, failed_reason: null },
            });
            expect(await cart.ask()).toBe("held");
            expect(await entries("refund_needed")).toHaveLength(1);
          });

          it.each(
            both.flatMap((gateway) =>
              [PROVIDERS[gateway], COD_PROVIDER].map((next) => [gateway, next] as const),
            ),
          )("%s: %s does not start until staff settled it", async (gateway, next) => {
            const cart = await otherAmount(gateway);
            const before = starts();
            for (let i = 0; i < 2; i++) {
              const res = await cart.startPayment(next);
              expect([res.status, res.data.code]).toEqual([409, "cart_paying"]);
            }
            expect(starts()).toBe(before);
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).id).toBe(cart.paymentId);
            // Staff are told once, and nothing is sent back by itself.
            const told = await entries("refund_needed");
            expect(told).toHaveLength(1);
            expect(told[0]).toMatchObject({
              entity_id: cart.paymentId,
              after: { gateway, amount: "?", cart_id: cart.cartId },
            });
            expect(gw.requests.filter((r) => /refund/i.test(r.url))).toEqual([]);

            await recordAudit(container, {
              actor: { user_id: null, role: null },
              action: "payment.refund_needed_settled",
              entity_type: "payment",
              entity_id: cart.paymentId,
              after: {},
              source: "system",
            });
            expect(await cart.ask()).toBe("settled");
            expect((await cart.startPayment(next)).status).toBe(200);
          });

          describe("the cart stays as it is until staff settled it", () => {
            const feeOn = async () => {
              const method = (code: string, fee_percent: number) => ({
                code,
                name: { en: code, bn: "" },
                min_order: null,
                max_order: null,
                districts: [],
                fee_percent,
              });
              const value = {
                methods: [
                  method("cod", 0),
                  method("showroom", 0),
                  method("sslcommerz", 2),
                  method("bkash", 2),
                ],
              };
              const res = await api.post(
                "/admin/settings/payments",
                { value },
                { headers: shop.now().owner },
              );
              expect(res.status).toBe(200);
            };
            type Cart = Awaited<ReturnType<typeof otherAmount>>;
            const post = (cart: Cart, path: string, body: object) =>
              api.post(`/store/carts/${cart.cartId}${path}`, body, {
                headers: cart.headers,
                validateStatus: () => true,
              });
            const read = async (cart: Cart) =>
              (await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers })).data.cart;
            const changes: [string, boolean, (cart: Cart) => Promise<unknown>][] = [
              [
                "another quantity",
                false,
                async (cart) => {
                  const [line] = (await read(cart)).items;
                  return post(cart, `/line-items/${line.id}`, { quantity: 2 });
                },
              ],
              [
                "another delivery method",
                false,
                async (cart) => {
                  const options = await container
                    .resolve(Modules.FULFILLMENT)
                    .listShippingOptions({}, { relations: ["type"] });
                  const other = options.find((o) => o.type.code !== DELIVERY_DHAKA)!;
                  return post(cart, "/shipping-methods", { option_id: other.id });
                },
              ],
              [
                "metadata, with a payment fee",
                true,
                (cart) => post(cart, "", { metadata: { locale: "bn" } }),
              ],
              ["cancelling", false, (cart) => post(cart, "/cancel-payment", {})],
              ["cancelling, with a payment fee", true, (cart) => post(cart, "/cancel-payment", {})],
            ];
            it.each(
              both.flatMap((gateway) =>
                changes.map(([name, fee, change]) => [gateway, name, fee, change] as const),
              ),
            )("%s: %s", async (gateway, name, fee, change) => {
              if (fee) {
                await seedStore(container, clients[0]!);
                await feeOn();
              }
              const cart = await otherAmount(gateway);
              expect(await cart.ask()).toBe("held");
              const before = await read(cart);
              const res = (await change(cart)) as { status: number; data: object };
              if (name.startsWith("cancelling")) {
                expect([res.status, res.data]).toEqual([200, { status: "paid" }]);
              } else expect(res).toMatchObject({ status: 409, data: { code: "cart_paying" } });
              const after = await read(cart);
              expect([after.total, after.items.length]).toEqual([
                before.total,
                before.items.length,
              ]);
              expect((await cart.session()).id).toBe(cart.paymentId);
              expect(await cart.ask()).toBe("held");
              expect((await cart.startPayment(COD_PROVIDER)).data.code).toBe("cart_paying");

              // Staff settle it on the order queue page: the cart is the shopper's again, also when
              // the gateway does not answer, and the shop no longer says that it checks a payment.
              const list = "/admin/unsettled-payments";
              const { headers } = { headers: shop.now().owner };
              const { notes } = (await api.get(list, { headers })).data;
              expect(notes).toHaveLength(1);
              gw.down = fee;
              await api.post(`${list}/notes/${notes[0].id}/settle`, { note: "Sent" }, { headers });
              const free = await read(cart);
              expect(free.payment_collection?.payment_sessions ?? []).toEqual([]);
              expect(free.items).toHaveLength(1);
              expect(await cart.ask()).toBe("settled");
              expect((await post(cart, "", { metadata: { locale: "en" } })).status).toBe(200);
              expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
              expect((await cart.complete()).type).toBe("order");
              expect(await entries("refund_needed")).toHaveLength(1);
            });
          });

          it("staff could not be told: nothing starts either", async () => {
            const cart = await otherAmount("sslcommerz");
            const before = starts();
            const started: { status: number } = await whileAuditRefused(container, () =>
              cart.startPayment(SSL_PROVIDER),
            );
            expect(started.status).toBeGreaterThanOrEqual(400);
            expect(await entries("refund_needed")).toEqual([]);
            expect(starts()).toBe(before);
            expect((await cart.session()).id).toBe(cart.paymentId);
          });
        });

        it("another payment that began while the gateway was asked stays the only one", async () => {
          const cart = await failed("sslcommerz");
          cart.pay();
          let answer!: () => void;
          gw.slow = new Promise((r) => (answer = r));
          const asked = gw.requests.length;
          const question = reopenFailedPayment(container, cart.cartId);
          while (gw.requests.length === asked) await new Promise((r) => setTimeout(r, 20));
          const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "cart",
            fields: ["payment_collection.id"],
            filters: { id: cart.cartId },
          });
          const cash = await container
            .resolve(Modules.PAYMENT)
            .createPaymentSession(data[0]!.payment_collection!.id, {
              provider_id: COD_PROVIDER,
              currency_code: "bdt",
              amount: Number(cart.total),
              data: {},
            });
          answer();
          gw.slow = null;
          expect(await question).toBe(false);
          const { data: sessions } = await container
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "payment_session",
              fields: ["id", "status"],
              filters: { payment_collection_id: data[0]!.payment_collection!.id },
            });
          expect(sessions.filter((x) => x.status !== "error").map((x) => x.id)).toEqual([cash.id]);
        });

        it("asked 30 times for a cart in 15 minutes: refused, and the payment is not touched", async () => {
          const cart = await failed("sslcommerz");
          for (let i = 0; i < 30; i++) expect((await cart.complete()).type).toBe("refused");
          cart.pay();
          const asked = gw.requests.length;
          const post = (path: string, body: object) =>
            api.post(path, body, { headers: cart.headers, validateStatus: () => true });
          expect((await post(`/store/carts/${cart.cartId}/complete`, {})).status).toBe(429);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(429);
          expect(gw.requests.length).toBe(asked);
          expect((await cart.session()).status).toBe("error");
        });

        it("paid, but the order cannot be placed: the payment holds the cart, no second one", async () => {
          const cart = await failed("sslcommerz");
          cart.pay();
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("update cart_shipping_method set deleted_at = now()");
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");
          expect(await cart.ask()).toBe("settled");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
        });

        it("the customer's session ended: the order is theirs all the same", async () => {
          const { publishableKey } = await seedStore(container, clients[0]!);
          const pk = { "x-publishable-api-key": publishableKey };
          const { headers } = await newCustomer(api, pk, "late@example.test");
          const cart = await failed("sslcommerz", headers);
          cart.pay();
          const res = await api.post(`/store/carts/${cart.cartId}/complete`, {}, { headers: pk });
          expect(res.data).toMatchObject({ type: "order", guest_return: true });
          expect((await api.get("/store/orders", { headers })).data.orders).toHaveLength(1);
        });
      });

      describe("SSLCOMMERZ", () => {
        beforeEach(async () => {
          await switchOn("sslcommerz", SSL_KEYS);
        });

        it("a failed payment that is paid later: the notification places one order (issue 2101)", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");

          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
          const paid = { status: "VALID", tran_id: ref, amount: cart.total };
          expect((await ipn(paid)).status).toBe(200);
          const orderId = await paidOrder(cart.cartId);
          expect(orderId).toBeTruthy();
          expect((await ipn(paid)).status).toBe(200);
          await sleep(8_000);
          expect(await orderOf(cart.cartId)).toBe(orderId);
          expect(await orderPayment(orderId!)).toHaveLength(1);
        });

        it.each([-40, 0, 40])(
          "a failed payment, paid: the notification and a new start at the same moment (%i ms) make one order (issue 2101)",
          async (ms) => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
            expect((await cart.complete()).type).toBe("refused");
            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
            const starts = () => gw.requests.filter((r) => r.url.endsWith("api.php")).length;
            const before = starts();
            // Medusa handles the notification itself some seconds after it arrives: a start then,
            // and one at each moment around it.
            const [message, first] = await Promise.all([
              sleep(Math.max(0, -ms)).then(() =>
                ipn({ status: "VALID", tran_id: ref, amount: cart.total }),
              ),
              sleep(Math.max(0, ms)).then(() => cart.startPayment(SSL_PROVIDER)),
            ]);
            expect([message.status, first.status]).toEqual([200, 409]);
            const orderId = paidOrder(cart.cartId);
            for (let i = 0; i < 12; i++) {
              expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
              await sleep(500);
            }
            expect(await orderId).toBeTruthy();
            expect(starts()).toBe(before);
            expect(await orderPayment((await orderId)!)).toHaveLength(1);
          },
        );

        it("a notification waits for the turn of a payment start, and asks again then (issue 2101)", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
          expect((await cart.complete()).type).toBe("refused");
          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
          let free!: () => void;
          const turn = inTurn(container, cart.cartId, () => new Promise<void>((r) => (free = r)));
          await ipn({ status: "VALID", tran_id: ref, amount: cart.total });
          // Handled by now, had it not waited.
          await sleep(8_000);
          expect((await cart.session()).status).toBe("error");
          free();
          await turn;
          expect(await paidOrder(cart.cartId)).toBeTruthy();
        });

        it.each(["cart", "payment"])(
          "a failed payment whose cart has an order (by its %s link): left to staff (issue 2101)",
          async (by) => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
            expect((await cart.complete()).type).toBe("refused");

            // The order exists, and the cart is not marked as ordered.
            const other = await openCart();
            await other.startPayment(COD_PROVIDER);
            const orderId = (await other.complete()).order!.id;
            const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
            if (by === "cart") {
              await pg.raw("update order_cart set cart_id = ? where order_id = ?", [
                cart.cartId,
                orderId,
              ]);
            } else {
              await pg.raw(
                `update order_payment_collection set payment_collection_id =
                     (select payment_collection_id from cart_payment_collection where cart_id = ?)
                    where order_id = ?`,
                [cart.cartId, orderId],
              );
            }
            const orders = async () =>
              (await pg.raw('select count(*)::int as n from "order"')).rows[0].n;
            const before = await orders();

            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
            const paid = { status: "VALID", tran_id: ref, amount: cart.total };
            expect((await ipn(paid)).status).toBe(200);
            await sleep(8_000);
            expect(await reopenFailedPayment(container, cart.cartId)).toBe(false);
            expect((await cart.session()).status).toBe("error");
            expect(await orders()).toBe(before);
          },
        );
      });
    });
  },
});
