import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import orderPaidWithoutStock from "../../src/subscribers/order-paid-without-stock";
import { COD_PROVIDER, DELIVERY_DHAKA, STORE_PICKUP, seedStore } from "../../src/lib/seed-store";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { withConnectionsLeft } from "../helpers/connections";
import { staffUser } from "../helpers/staff";
import {
  SSL_PROVIDER,
  BKASH_PROVIDER,
  SSL_KEYS,
  BKASH_KEYS,
  SSL,
  clients,
  fake,
  onlinePaymentShop,
  type OnlinePaymentShop,
} from "../helpers/online-payments";

jest.setTimeout(180 * 1000);

// Online gateways (#491, #500, #506): settings, paying, notifications. The other parts have files of
// their own (online-payments-*.spec.ts), so that none runs for long.
// Both gateways are mocks (helpers/online-payments.ts): no request leaves the test.

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("online payment gateways (#491)", () => {
      const shop = onlinePaymentShop({ api, getContainer });
      const {
        save,
        switchOn,
        openCart,
        orderPayment,
        cod,
        showroom,
        ssl,
        bkash,
        trackStock,
        paidWithoutStock,
        ipn,
        orderOf,
        sleep,
        paidOrder,
      } = shop;
      let container: MedusaContainer;
      let gw: OnlinePaymentShop["gw"];
      let logged: OnlinePaymentShop["logged"];
      let owner: OnlinePaymentShop["owner"];
      beforeEach(() => {
        ({ container, gw, logged, owner } = shop.now());
      });

      it("a payment session cannot be updated from the store; starting one works", async () => {
        const cart = await openCart();
        const long = "x".repeat(50_000);
        const started = await cart.startPayment(COD_PROVIDER, {
          locale: "bn",
          shopper: { name: long },
          other: long,
        });
        expect(started.status).toBe(200);
        // Only an online gateway's session starts with data.
        expect(JSON.stringify((await cart.session()).data)).not.toMatch(/xxx|locale|shopper|other/);
        const headers = {
          "x-publishable-api-key": started.config.headers["x-publishable-api-key"],
        };
        const before = await cart.session();
        const start = started.config.url!;
        const path = `${start}/${before.id}`;
        const upper = path.replace("/store/", "/STORE/").replace("sessions", "SESSIONS");
        for (const url of [
          path,
          `${path}/`,
          `${path}?fields=id`,
          upper,
          `${upper}/`,
          path.replace("payses_", "%70ayses_"),
          path.replace("payment-sessions", "%70ayment-sessions"),
          path.replace("/store/", "/%73tore/"),
        ]) {
          for (const body of [{ client_data: { any: 1 } }, {}]) {
            const res = await api.post(url, body, { headers, validateStatus: () => true });
            expect([url, body, res.status]).toEqual([url, body, 404]);
          }
        }
        expect((await cart.session()).data).toEqual(before.data);
        for (const url of [start, `${start}/`]) {
          const res = await api.post(url, { provider_id: COD_PROVIDER }, { headers });
          expect([url, res.status]).toEqual([url, 200]);
        }
        expect((await cart.complete()).type).toBe("order");
      });

      describe("switched off (the default)", () => {
        it.each(clients.map((c) => [c.id, c] as const))(
          "%s: checkout offers COD and pay at showroom only, and a gateway cannot be started",
          async (_id, client) => {
            const cart = await openCart(DELIVERY_DHAKA, client);
            expect(await cart.methods()).toEqual({
              shipping: "delivery",
              payment_methods: [cod],
              by_shipping: { delivery: [cod], pickup: [showroom] },
            });
            for (const provider of [SSL_PROVIDER, BKASH_PROVIDER]) {
              expect((await cart.startPayment(provider)).status).toBeGreaterThanOrEqual(400);
            }
            expect(gw.requests).toHaveLength(0);
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect((await cart.complete()).type).toBe("order");
          },
        );

        it("keys without the switch, or the switch without keys, change nothing", async () => {
          const cart = await openCart();
          await save("sslcommerz", { mode: "sandbox", ...SSL_KEYS });
          await save("bkash", { enabled: "on", mode: "sandbox" });
          expect((await cart.methods()).by_shipping).toEqual({
            delivery: [cod],
            pickup: [showroom],
          });
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBeGreaterThanOrEqual(400);
          expect(gw.requests).toHaveLength(0);
        });
      });

      describe("settings", () => {
        it("only the Owner may switch a gateway on; the change is audited without the keys", async () => {
          const manager = (await staffUser(container, "manager")).headers;
          expect((await save("sslcommerz", { enabled: "on" }, manager)).status).toBe(403);

          const saved = await save("sslcommerz", { enabled: "on", mode: "sandbox", ...SSL_KEYS });
          expect(saved.status).toBe(200);
          expect(saved.data.integration).toMatchObject({ slug: "sslcommerz", configured: true });
          expect(JSON.stringify(saved.data)).not.toContain(SSL_KEYS.store_password);

          const entries = await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ entity_id: "sslcommerz" });
          expect(entries).toHaveLength(1);
          expect(entries[0]!.after).toMatchObject({
            enabled: "on",
            mode: "sandbox",
            rotated_fields: ["store_password"],
          });
          expect(JSON.stringify(entries)).not.toContain(SSL_KEYS.store_password);
        });
      });

      describe("SSLCOMMERZ", () => {
        beforeEach(async () => {
          await switchOn("sslcommerz", SSL_KEYS);
        });

        it("is listed after the default method, for delivery and pickup", async () => {
          const delivery = await openCart();
          expect(await delivery.methods()).toMatchObject({
            payment_methods: [cod, ssl],
            by_shipping: { delivery: [cod, ssl], pickup: [showroom, ssl] },
          });
          const pickup = await openCart(STORE_PICKUP);
          expect((await pickup.methods()).payment_methods).toEqual([showroom, ssl]);
        });

        it("an email or a phone number reaches the gateway whole, or the fallback does", async () => {
          const cart = await openCart();
          const sent = async (shopper: object) => {
            expect((await cart.startPayment(SSL_PROVIDER, { shopper })).status).toBe(200);
            const form = new URLSearchParams(
              gw.requests.filter((r) => r.url.endsWith("/gwprocess/v4/api.php")).at(-1)!.body,
            );
            // One open payment per cart (issue 1887).
            expect(await cart.cancel()).toBe("cancelled");
            return [form.get("cus_email"), form.get("cus_phone")];
          };
          const own = ["shopper@example.test", "01700000000"];
          expect(await sent({ email: own[0], phone: own[1] })).toEqual(own);
          const fallback = [expect.stringMatching(/^customer@/), "00000000000"];
          for (const [email, phone] of [
            ["a\0b@example.test", "0170\u00000000000"],
            [`a${"\ud83d"}b@example.test`, `0170${"\ud83d"}000000`],
            [`${"x".repeat(300)}@example.test`, "0".repeat(300)],
          ]) {
            expect(await sent({ email, phone })).toEqual(fallback);
          }
        });

        it("session → paid at the gateway → order captured; a repeat changes nothing", async () => {
          const cart = await openCart();
          const started = await cart.startPayment(SSL_PROVIDER, {
            locale: "bn",
            shopper: { name: "Test Shopper", phone: "01700000000" },
            // A shopper cannot choose the amount or the reference: the server's own are used.
            amount: "1.00",
            ref: "SOMEONEELSE",
            other: "not kept",
          });
          expect(started.status).toBe(200);
          const s = await cart.session();
          const ref = s.id.replace("payses_", "");
          expect(started.data.payment_collection.payment_sessions).toMatchObject([{ id: s.id }]);
          expect(s.data).not.toHaveProperty("other");
          // The browser gets the payment page only.
          expect(started.data.payment_collection.payment_sessions[0].data).toEqual({
            redirect_url: `${SSL}/EasyCheckOut/test${ref}`,
          });
          expect(s.data).toMatchObject({
            ref,
            amount: cart.total,
            redirect_url: `${SSL}/EasyCheckOut/test${ref}`,
            shopper: null,
          });

          const init = new URLSearchParams(gw.requests[0]!.body);
          expect(Object.fromEntries(init)).toMatchObject({
            total_amount: cart.total,
            currency: "BDT",
            tran_id: ref,
            success_url: "http://localhost:3000/bn/checkout/payment/callback",
            fail_url: "http://localhost:3000/bn/checkout/payment/callback",
            cancel_url: "http://localhost:3000/bn/checkout/payment/callback",
            ipn_url: "https://api.shop.test/hooks/payment/sslcommerz_default",
            cus_name: "Test Shopper",
          });

          // Coming back before paying (or opening the return page by hand) places no order.
          const early = await cart.complete();
          expect(early.type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");
          // ... and tells nobody an order was placed (no confirmation email, no staff alert).
          const notifications = container.resolve(Modules.NOTIFICATION);
          await new Promise((r) => setTimeout(r, 1500));
          expect(await notifications.listNotifications({})).toHaveLength(0);

          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
          const done = await cart.complete();
          expect(done.type).toBe("order");
          for (let i = 0; i < 16 && !(await notifications.listNotifications({})).length; i++) {
            await new Promise((r) => setTimeout(r, 500));
          }
          expect(await notifications.listNotifications({})).toEqual([
            expect.objectContaining({ template: "order-placed" }),
          ]);
          const payments = await orderPayment(done.order!.id);
          expect(payments).toHaveLength(1);
          expect(payments[0]).toMatchObject({
            provider_id: SSL_PROVIDER,
            amount: Number(cart.total),
          });
          expect(payments[0].captured_at).toBeTruthy();
          expect(payments[0].data).toMatchObject({
            val_id: `val-${ref}`,
            bank_tran_id: `bank-${ref}`,
          });
          const shown = await api.post(
            `/store/carts/${cart.cartId}/complete?fields=${encodeURIComponent("*payment_collections.payments")}`,
            {},
            {
              headers: { "x-publishable-api-key": started.config.headers["x-publishable-api-key"] },
            },
          );
          expect(shown.data.order.payment_collections[0].payments).toMatchObject([
            { id: payments[0].id, provider_id: SSL_PROVIDER, data: {} },
          ]);
          expect(JSON.stringify(shown.data)).not.toContain(`val-${ref}`);
          // No card number is kept.
          expect(JSON.stringify(payments)).not.toMatch(/\b432155\b/);

          // Refresh, back button, double callback: the same order, one payment, one capture.
          const again = await cart.complete();
          expect(again).toMatchObject({ type: "order", order: { id: done.order!.id } });
          const after = await orderPayment(done.order!.id);
          expect(after).toHaveLength(1);
          expect(after[0].captures).toHaveLength(1);
        });

        it("failed at the gateway: no order, and the shopper can still pay cash on delivery", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "FAILED", amount: cart.total }]);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");

          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        });

        it.each([
          ["a smaller amount", { status: "VALID", amount: "10.00" }],
          ["another currency", { status: "VALID", amount: "", currency: "USD" }],
        ])("paid with %s is never accepted", async (_name, row) => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ ...row, amount: row.amount || cart.total }]);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
        });

        it("gateway timeout: nothing is lost, the payment is confirmed on the next check", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);

          gw.down = true;
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");

          gw.down = false;
          expect((await cart.complete()).type).toBe("order");
        });

        it("a gateway that does not answer cannot start a payment", async () => {
          const cart = await openCart();
          gw.down = true;
          const res = await cart.startPayment(SSL_PROVIDER);
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).not.toContain(SSL_KEYS.store_password);
          expect(await cart.session()).toBeUndefined();
        });

        it("a session dropped while the gateway does not answer is logged; an unpaid one is not", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const unpaid = (await cart.session()).data.ref!;
          expect(await cart.cancel()).toBe("cancelled");
          expect(logged().join("\n")).not.toContain(unpaid);

          await cart.startPayment(SSL_PROVIDER);
          const { id, data } = await cart.session();
          gw.down = true;
          await container.resolve(Modules.PAYMENT).deletePaymentSession(id);
          expect(logged()).toContainEqual(
            expect.stringMatching(
              new RegExp(
                `session closed without an order, reference ${data.ref}: check the merchant`,
              ),
            ),
          );
        });

        describe("marked completed 25 hours ago", () => {
          const old = () =>
            container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
              `update cart set completed_at = now() - interval '25 hours';
                 update payment_session set created_at = now() - interval '25 hours'`,
            );
          const orders = async () =>
            (await container.resolve(Modules.ORDER).listOrders({})).map((o) => o.id);
          const press = async (cart: { cartId: string; headers: object }) => {
            const { status, data } = await api.post(
              `/store/carts/${cart.cartId}/complete`,
              {},
              { headers: cart.headers, validateStatus: () => true },
            );
            return { status, data };
          };
          const PLACED = { status: 409, data: { code: "order_placed" } };

          /** The payment step fails, and so does taking the mark off the cart again. */
          async function withoutOrder(provider: string) {
            await switchOn("sslcommerz", SSL_KEYS);
            const cart = await openCart();
            await cart.startPayment(provider);
            const away = () => Promise.reject(new Error("database away"));
            const carts = container.resolve(Modules.CART);
            jest
              .spyOn(container.resolve(Modules.PAYMENT), "authorizePaymentSession")
              .mockImplementationOnce((() => {
                jest.spyOn(carts, "updateCarts").mockImplementationOnce(away as never);
                return away();
              }) as never);
            expect((await cart.complete()).type).toBe("refused");
            expect(await orders()).toEqual([]);
            expect((await carts.retrieveCart(cart.cartId)).completed_at).toBeTruthy();
            await old();
            return cart;
          }

          it("no order, and paid: completing it places one order", async () => {
            const cart = await withoutOrder(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);
            const both = await Promise.all([press(cart), press(cart)]);
            const [id, ...more] = await orders();
            expect(more).toEqual([]);
            // Medusa refuses a second request while the first one runs.
            const placed = both.filter((r) => r.status === 200);
            expect(placed.length).toBeGreaterThan(0);
            for (const r of placed) expect(r.data).toMatchObject({ type: "order", order: { id } });
            expect(await orderPayment(id!)).toHaveLength(1);
            await old();
            expect(await press(cart)).toMatchObject(PLACED);
            expect(await orders()).toEqual([id]);
          });

          it("no order, and staff decide about the payment: refused, and it stays in their list", async () => {
            const cart = await withoutOrder(SSL_PROVIDER);
            const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
            gw.sslRows.set(ref, [{ status: "VALID", amount }]);
            const needed = { gateway: "sslcommerz" as const, ref, reference: ref, amount };
            expect(await tellRefundNeeded(needed)).toBe(true);
            expect((await press(cart)).status).not.toBe(200);
            expect(await orders()).toEqual([]);
            const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
            expect(data.notes).toMatchObject([{ kind: "payment_not_saved", reference: ref }]);
          });

          it("no order, and not paid: still no order, and nothing of the cart is shown", async () => {
            const cart = await withoutOrder(SSL_PROVIDER);
            const { data } = await press(cart);
            expect(data).not.toMatchObject({ code: "order_placed" });
            expect(JSON.stringify(data)).not.toMatch(/01700000000|shopper@|Road 1/);
            expect(await orders()).toEqual([]);
            const read = await api.get(`/store/carts/${cart.cartId}`, { headers: cart.headers });
            expect(JSON.stringify(read.data)).not.toMatch(/01700000000|shopper@|Road 1/);
          });

          it("no order, cash on delivery: refused", async () => {
            expect(await press(await withoutOrder(COD_PROVIDER))).toMatchObject(PLACED);
            expect(await orders()).toEqual([]);
          });
        });

        it("a risky payment places the order and warns staff", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const ref = (await cart.session()).data.ref!;
          gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total, risk: "1" }]);
          expect((await cart.complete()).type).toBe("order");
          expect(logged()).toContainEqual(
            expect.stringContaining(`RISKY PAYMENT, check before shipping, reference ${ref}`),
          );
        });

        it("paid, then too little stock for the lines together: the order is still placed, staff are told once (issues 1775, 1795)", async () => {
          const cart = await openCart();
          const line = { variant_id: cart.variantId, quantity: 1, metadata: { gift: "x" } };
          await api.post(`/store/carts/${cart.cartId}/line-items`, line, { headers: cart.headers });
          await cart.startPayment(SSL_PROVIDER);
          // While the shopper pays, the product becomes tracked with 1 left for two lines of 1.
          await trackStock(cart, 1);
          const { ref, amount } = (await cart.session()).data;
          gw.sslRows.set(ref!, [{ status: "VALID", amount: amount! }]);
          // Refusing here would leave money taken with no order.
          const { type, order } = await cart.complete();
          expect(type).toBe("order");
          // The event bus may deliver an event more than once, also at the same moment.
          const again = { event: { data: { id: order!.id } }, container } as never;
          await Promise.all([1, 2, 3].map(() => orderPaidWithoutStock(again)));
          await new Promise((r) => setTimeout(r, 1500));
          const { display_id } = await container.resolve(Modules.ORDER).retrieveOrder(order!.id);
          expect(await paidWithoutStock()).toEqual([
            expect.objectContaining({
              entity_id: order!.id,
              actor_user_id: null,
              after: {
                gateway: "sslcommerz",
                reference: ref,
                amount,
                order: display_id,
                products: [{ title: expect.stringMatching(/^Test camera/), short: 1 }],
              },
            }),
          ]);
        });

        it("a session whose amount is not the cart total never completes the cart", async () => {
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const s = await cart.session();
          gw.sslRows.set(s.data.ref!, [{ status: "VALID", amount: cart.total }]);
          // Cannot happen through the Store API (Medusa drops the session when the total
          // changes); this is the second lock.
          await container.resolve(Modules.PAYMENT).updatePaymentSession({
            id: s.id,
            amount: Number(cart.total) - 1000,
            currency_code: "bdt",
            data: s.data,
          });
          expect((await cart.complete()).type).toBe("refused");
        });

        it("starting gateway payments is limited per cart; cash on delivery is not", async () => {
          const cart = await openCart();
          for (let i = 0; i < 5; i++) {
            expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
            expect(await cart.cancel()).toBe("cancelled");
          }
          expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(429);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          // Another cart from the same address still has room (30 per address).
          const other = await openCart();
          expect((await other.startPayment(SSL_PROVIDER)).status).toBe(200);
        });

        it("the limit counts the payment collection, however its id is written", async () => {
          const cart = await openCart();
          for (let i = 0; i < 5; i++) {
            expect((await cart.startPayment(SSL_PROVIDER)).status).toBe(200);
            expect(await cart.cancel()).toBe("cancelled");
          }
          for (const path of [
            `/store/payment-collections/${cart.collectionId.replace("_", "%5F")}/payment-sessions`,
            `/store/Payment-Collections/${cart.collectionId}/Payment-Sessions`,
          ]) {
            const res = await api.post(
              path,
              { provider_id: SSL_PROVIDER },
              { headers: cart.headers, validateStatus: () => true },
            );
            expect([path, res.status]).toEqual([path, 429]);
          }
        });

        describe("IPN", () => {
          it("places the order when the shopper never comes back, after asking the gateway", async () => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            gw.sslRows.set(ref, [{ status: "VALID", amount: cart.total }]);

            const fields = { status: "VALID", tran_id: ref, amount: cart.total };
            const orderId = await withConnectionsLeft(container, 1, async () => {
              expect((await ipn(fields)).status).toBe(200);
              return paidOrder(cart.cartId);
            });
            expect(orderId).toBeTruthy();
            expect(await orderPayment(orderId!)).toHaveLength(1);

            // The shopper's own return afterwards finds the same order.
            expect(await cart.complete()).toMatchObject({ type: "order", order: { id: orderId } });
          });

          it("a forged IPN marks nothing paid, and one for an unknown transaction is dropped", async () => {
            const cart = await openCart();
            await cart.startPayment(SSL_PROVIDER);
            const ref = (await cart.session()).data.ref!;
            // The gateway knows of no payment for this session.
            expect((await ipn({ status: "VALID", tran_id: ref, amount: cart.total })).status).toBe(
              200,
            );
            expect((await ipn({ status: "VALID", tran_id: "0".repeat(26) })).status).toBe(200);
            expect((await ipn({ status: "VALID", tran_id: "'; drop table" })).status).toBe(200);
            // Past Medusa's webhook delay, then until the refused completion has been undone.
            await sleep(8_000);
            for (let i = 0; i < 20 && (await orderOf(cart.cartId)); i++) await sleep(500);
            expect(await orderOf(cart.cartId)).toBeUndefined();
            expect((await cart.session()).status).toBe("pending");
          });

          it("is limited per transaction", async () => {
            const fields = { status: "VALID", tran_id: "1".repeat(26) };
            for (let i = 0; i < 5; i++) expect((await ipn(fields)).status).toBe(200);
            expect((await ipn(fields)).status).toBe(429);
            // Medusa takes the provider with or without its "pp_" prefix: one limit for both.
            expect((await ipn(fields, "pp_sslcommerz_default")).status).toBe(429);
            expect((await ipn({ ...fields, tran_id: "2".repeat(26) })).status).toBe(200);
          });
        });
      });

      describe("bKash", () => {
        beforeEach(async () => {
          await switchOn("bkash", BKASH_KEYS);
        });

        it("create → approved → execute + query → order captured; a repeat changes nothing", async () => {
          const cart = await openCart();
          expect((await cart.methods()).payment_methods).toEqual([cod, bkash]);
          const started = await cart.startPayment(BKASH_PROVIDER, {
            shopper: { phone: "01700000000" },
            payment_id: "SOMEONE-ELSES-PAYMENT",
          });
          expect(started.status).toBe(200);
          const s = await cart.session();
          const [paymentId] = [...gw.bkash.keys()];
          expect(s.data).toMatchObject({
            payment_id: paymentId,
            amount: cart.total,
            redirect_url: expect.stringContaining("https://sandbox.payment.bkash.com/"),
          });
          const create = gw.requests.find((r) => r.url.endsWith("/payment/create"))!;
          expect(JSON.parse(create.body)).toMatchObject({
            amount: cart.total,
            currency: "BDT",
            intent: "sale",
            payerReference: "01700000000",
            merchantInvoiceNumber: s.data.ref,
            callbackURL: "http://localhost:3000/checkout/payment/return",
          });
          expect(create.headers["x-app-key"]).toBe(BKASH_KEYS.app_key);

          gw.bkash.get(paymentId!)!.approved = true;
          const done = await cart.complete();
          expect(done.type).toBe("order");
          const payments = await orderPayment(done.order!.id);
          expect(payments[0]).toMatchObject({
            provider_id: BKASH_PROVIDER,
            amount: Number(cart.total),
          });
          expect(payments[0].captured_at).toBeTruthy();
          expect(payments[0].data).toMatchObject({ trx_id: "TRX1" });
          // The payer's wallet number is not kept.
          expect(JSON.stringify(payments)).not.toContain("01700000001");

          const again = await cart.complete();
          expect(again).toMatchObject({ type: "order", order: { id: done.order!.id } });
          expect(await orderPayment(done.order!.id)).toHaveLength(1);
          // One token for the whole flow (bKash allows two grants an hour).
          expect(gw.grants).toBe(1);
        });

        it("cancelled on bKash's page: no order, the cart is kept for another try", async () => {
          const cart = await openCart();
          await cart.startPayment(BKASH_PROVIDER);
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          // A new payment can be started for the same cart.
          expect((await cart.startPayment(BKASH_PROVIDER)).status).toBe(200);
          expect(gw.bkash.size).toBe(2);
        });

        it("dropping a session the shopper approved never takes their money", async () => {
          const cart = await openCart();
          await cart.startPayment(BKASH_PROVIDER);
          const [paymentId] = [...gw.bkash.keys()];
          gw.bkash.get(paymentId!)!.approved = true;
          // Approved on bKash's page, then cancelled in the shop: the payment is only looked at.
          expect(await cart.cancel()).toBe("cancelled");
          expect(gw.bkash.get(paymentId!)!.executed).toBe(0);
          expect(gw.requests.some((r) => r.url.endsWith("/query/payment"))).toBe(true);
          expect(logged().join("\n")).not.toContain("REFUND NEEDED");
          // The shopper's return from bKash's page afterwards confirms nothing either.
          expect((await cart.complete()).type).toBe("refused");
          expect(gw.bkash.get(paymentId!)!.executed).toBe(0);
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        });

        it("bKash not answering: the payment stays open, and only bKash's own answer ends it", async () => {
          const cart = await openCart();
          await cart.startPayment(BKASH_PROVIDER);
          const [paymentId] = [...gw.bkash.keys()];
          gw.bkash.get(paymentId!)!.approved = true;

          gw.down = true;
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");

          gw.down = false;
          expect((await cart.complete()).type).toBe("refused");
          expect(gw.bkash.get(paymentId!)!.executed).toBe(0);
          gw.bkash.get(paymentId!)!.executed = 1; // the confirmation got through after all
          expect((await cart.complete()).type).toBe("order");
        });
      });

      // Owner decision: no money goes back by itself; staff check and approve every refund.
      it("staff cancelling a paid order moves no money at the gateway", async () => {
        await switchOn("bkash", BKASH_KEYS);
        const cart = await openCart();
        await cart.startPayment(BKASH_PROVIDER, { shopper: { phone: "01700000000" } });
        const [paymentId] = [...gw.bkash.keys()];
        gw.bkash.get(paymentId!)!.approved = true;
        const { order } = await cart.complete();
        expect((await orderPayment(order!.id))[0].captured_at).toBeTruthy();

        const staff = (await staffUser(container, "order_manager")).headers;
        const asked = gw.requests.length;
        await api.post(
          `/admin/orders/${order!.id}/cancel`,
          {},
          { headers: staff, validateStatus: () => true },
        );
        // Whether the cancel is refused or goes on, the gateway is asked for nothing.
        expect(gw.requests.slice(asked).map((r) => r.url)).toEqual([]);
      });

      it("switching a gateway off hides it and stops new payments", async () => {
        await switchOn("sslcommerz", SSL_KEYS);
        const cart = await openCart();
        expect((await cart.methods()).payment_methods).toEqual([cod, ssl]);
        await save("sslcommerz", { enabled: "off" });
        expect((await cart.methods()).payment_methods).toEqual([cod]);
        expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
      });

      it("the footer's payment marks follow what checkout offers (issue 945)", async () => {
        const seeded = await seedStore(container, clients[0]!);
        const marks = async () => {
          const { payment_marks, payment_gateway } = (
            await api.get("/store/settings/storefront", {
              headers: { "x-publishable-api-key": seeded.publishableKey },
            })
          ).data.storefront;
          return { payment_marks, payment_gateway };
        };
        const none = { payment_marks: [], payment_gateway: null };
        expect(await marks()).toEqual(none);

        // Keys without the switch, or the switch without keys: checkout offers nothing online.
        await save("sslcommerz", { mode: "sandbox", ...SSL_KEYS });
        await save("bkash", { enabled: "on", mode: "sandbox" });
        expect(await marks()).toEqual(none);

        await save("sslcommerz", { enabled: "on" });
        expect(await marks()).toEqual({
          payment_marks: ["visa", "mastercard", "amex"],
          payment_gateway: "SSLCOMMERZ",
        });
        await save("bkash", { enabled: "on", mode: "sandbox", ...BKASH_KEYS });
        expect(await marks()).toEqual({
          payment_marks: ["bkash", "visa", "mastercard", "amex"],
          payment_gateway: "SSLCOMMERZ",
        });
        const cart = await openCart();
        expect((await cart.methods()).payment_methods).toEqual([cod, ssl, bkash]);

        await save("sslcommerz", { enabled: "off" });
        expect(await marks()).toEqual({ payment_marks: ["bkash"], payment_gateway: null });
        expect((await cart.methods()).payment_methods).toEqual([cod, bkash]);
        await save("bkash", { enabled: "off" });
        expect(await marks()).toEqual(none);
      });

      describe("removing a gateway's key", () => {
        const remove = () =>
          api.delete("/admin/integrations/sslcommerz/secrets/store_password", {
            headers: owner,
            validateStatus: () => true,
          });
        const setSession = (id: string, column: "created_at" | "status", value: Date | string) =>
          container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw("update payment_session set ?? = ? where id = ?", [column, value, id]);

        it("the store id is emptied and the mode swapped only after the gateway is switched off", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          for (const values of [
            { store_id: "" },
            { mode: "live" },
            { enabled: "off", store_id: "" },
            { enabled: "off", mode: "live" },
          ] as Record<string, string>[]) {
            const res = await save("sslcommerz", values);
            expect(res.status).toBe(400);
            expect(res.data.message).toBe("Switch this connection off and save first.");
          }
          // Replacing a value stays possible.
          expect((await save("sslcommerz", { store_id: "othershop" })).status).toBe(200);
          await save("sslcommerz", { enabled: "off" });
          // A payment refused because the gateway is off opens no session, so nothing has to wait.
          const cart = await openCart();
          const start = await cart.startPayment(SSL_PROVIDER);
          expect(start.status).toBe(400);
          expect(
            await container
              .resolve(Modules.PAYMENT)
              .listPaymentSessions({ provider_id: SSL_PROVIDER }),
          ).toEqual([]);
          expect((await save("sslcommerz", { store_id: "", mode: "live" })).status).toBe(200);
          expect((await remove()).status).toBe(200);
        });

        it("is refused while a customer may still be paying; a new key is saved over it", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await openCart();
          await cart.startPayment(SSL_PROVIDER);
          const session = await cart.session();
          await save("sslcommerz", { enabled: "off" });

          const refused = await remove();
          expect(refused.status).toBe(400);
          expect(refused.data.message).toMatch(
            /^A customer may still be paying\. Try again after \d+ [A-Z][a-z]{2} \d{4}, \d\d:\d\d\.$/,
          );
          // The ways round it: the store id emptied, sandbox and live swapped.
          for (const [box, value] of [
            ["store_id", ""],
            ["mode", "live"],
          ] as const) {
            const res = await save("sslcommerz", { [box]: value });
            expect(res.status).toBe(400);
            expect(res.data.message).toBe(refused.data.message);
          }
          // A failed check does not end it: the customer can pay again on the same page.
          await setSession(session.id, "status", "error");
          expect((await remove()).status).toBe(400);
          await setSession(session.id, "status", "pending");
          // A leaked key: replaced at any time, and the customer's payment is still confirmed.
          const leaked = await save("sslcommerz", { store_password: fake("storepw2") });
          expect(leaked.status).toBe(200);
          gw.sslRows.set(session.data.ref!, [{ status: "VALID", amount: cart.total }]);
          expect((await cart.complete()).type).toBe("order");
          // Paid and placed: nothing is open any more.
          expect((await remove()).status).toBe(200);
        });

        it("is allowed 24 hours after the last unfinished payment, whatever another gateway has open", async () => {
          await switchOn("sslcommerz", SSL_KEYS);
          await switchOn("bkash", BKASH_KEYS);
          const old = await openCart();
          await old.startPayment(SSL_PROVIDER);
          await (await openCart()).startPayment(BKASH_PROVIDER);
          await save("sslcommerz", { enabled: "off" });
          const { id } = await old.session();
          const hour = 60 * 60 * 1000;
          await setSession(id, "created_at", new Date(Date.now() - 23.9 * hour));
          expect((await remove()).status).toBe(400);
          await setSession(id, "created_at", new Date(Date.now() - 24.1 * hour));
          expect((await remove()).status).toBe(200);
          expect((await save("sslcommerz", { mode: "live", store_id: "" })).status).toBe(200);
        });
      });

      it("keys that cannot be read switch the gateway off; cash on delivery keeps working", async () => {
        await switchOn("sslcommerz", SSL_KEYS);
        const cart = await openCart();
        // E.g. the server's settings encryption key was replaced without the old one.
        const store = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const row = (await store.getRow("sslcommerz"))!;
        await store.updateIntegrationConnectors({
          id: row.id,
          credentials: { store_password: "enc:v1:not-an-envelope" },
        });

        expect((await cart.methods()).payment_methods).toEqual([cod]);
        expect((await cart.startPayment(SSL_PROVIDER)).status).toBeGreaterThanOrEqual(400);
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
      });
    });
  },
});
