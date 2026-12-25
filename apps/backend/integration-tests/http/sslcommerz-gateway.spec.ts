import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { resetUnsignedIpnWarning } from "../../src/modules/payment-sslcommerz/service";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { staffUser } from "../helpers/staff";
import {
  CARD_NO,
  mockSslcommerz,
  SSL_KEYS,
  SSL_LIVE,
  SSL_SANDBOX,
} from "../helpers/sslcommerz-mock";

jest.setTimeout(240 * 1000);

// SSLCOMMERZ hosted checkout v4.00 (#506) against a mock gateway on this machine that follows
// https://developer.sslcommerz.com/docs. No request leaves the test; the keys are fakes.

const PROVIDER = "pp_sslcommerz_default";
const [client] = loadAllClients();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

medusaIntegrationTestRunner({
  env: { BACKEND_PUBLIC_URL: "https://api.shop.test" },
  testSuite: ({ api, getContainer }) => {
    describe("SSLCOMMERZ against the mock gateway (#506)", () => {
      let ssl: Awaited<ReturnType<typeof mockSslcommerz>>;
      let container: MedusaContainer;
      let owner: { authorization: string };
      /** Every line the backend logged in this test, at any level. */
      let logged: () => string;

      beforeEach(async () => {
        container = getContainer();
        ssl = await mockSslcommerz();
        resetRateLimits();
        resetUnsignedIpnWarning();
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const spies = (["error", "warn", "info"] as const).map((l) => jest.spyOn(logger, l));
        logged = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join("\n");
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
      });
      afterEach(async () => {
        await ssl.close();
        jest.restoreAllMocks();
      });

      const save = (values: Record<string, string>) =>
        api.post("/admin/integrations/sslcommerz", { values }, { headers: owner });
      const switchOn = async (extra: Record<string, string> = {}) => {
        await seedStore(container, client!);
        await save({ enabled: "on", mode: "sandbox", ...SSL_KEYS, ...extra });
      };
      /** A cart with a payment started at the gateway; `ref` is our tran_id. */
      const startedCart = async () => {
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment(PROVIDER)).status).toBe(200);
        return { cart, ref: (await cart.session()).data.ref as string };
      };
      const paidOrder = async () => {
        const { cart, ref } = await startedCart();
        ssl.attempt(ref, { status: "VALID", amount: cart.total });
        const done = await cart.complete();
        expect(done.type).toBe("order");
        const [payment] = await orderPayments(container, done.order!.id);
        return { cart, ref, orderId: done.order!.id, payment };
      };
      const refund = (paymentId: string, amount: number) =>
        api.post(
          `/admin/payments/${paymentId}/refund`,
          { amount },
          { headers: owner, validateStatus: () => true },
        );
      /** SSLCOMMERZ's references kept on the payment's refund rows. */
      const refundRefs = (payment: {
        refunds: { metadata: { gateway: { refund_ref_id: string } } }[];
      }) => payment.refunds.map((r) => r.metadata.gateway.refund_ref_id).sort();
      const postIpn = (body: string) =>
        api.post("/hooks/payment/sslcommerz_default", body, {
          headers: { "content-type": "application/x-www-form-urlencoded" },
          validateStatus: () => true,
        });
      const orderOf = async (cartId: string) => {
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order_cart",
          fields: ["order_id"],
          filters: { cart_id: cartId },
        });
        return (data[0] as { order_id?: string } | undefined)?.order_id;
      };
      /** Medusa handles a webhook a few seconds after it arrives: wait for the paid order. */
      const orderFromIpn = async (cartId: string) => {
        for (const end = Date.now() + 30_000; Date.now() < end; await sleep(500)) {
          const orderId = await orderOf(cartId);
          if (orderId && (await orderPayments(container, orderId))[0]?.captured_at) return orderId;
        }
        return undefined;
      };
      const queries = () => ssl.sent("merchantTransIDvalidationAPI.php").length;
      /** The notifications kept for a reference. */
      const events = async (ref: string) => {
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          raw: (sql: string, bindings: unknown[]) => Promise<{ rows: any[] }>;
        };
        const { rows } = await pg.raw(
          `select source, reference, deliveries, outcome, payload from webhook_event where reference = ? order by created_at`,
          [ref],
        );
        return rows;
      };

      it("is off until switched on with every key: hidden, and no payment can start", async () => {
        await seedStore(container, client!);
        const cart = await gatewayCart(api, container);
        expect(await cart.methods()).toEqual(["cod"]);
        await save({ mode: "sandbox", ...SSL_KEYS });
        expect(await cart.methods()).toEqual(["cod"]);
        expect((await cart.startPayment(PROVIDER)).status).toBeGreaterThanOrEqual(400);
        expect(ssl.requests).toHaveLength(0);
        await save({ enabled: "on" });
        expect(await cart.methods()).toEqual(["cod", "sslcommerz"]);
      });

      it("paid: the session is for the cart's own total; a second callback changes nothing", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER, { amount: "1.00", ref: "SOMEONEELSE" });
        const ref = (await cart.session()).data.ref as string;
        expect(ssl.state.sessions.get(ref)).toEqual({
          amount: cart.total,
          ipn_url: "https://api.shop.test/hooks/payment/sslcommerz_default",
        });
        // Back on the success address without having paid: no order.
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");

        ssl.attempt(ref, { status: "VALID", amount: cart.total });
        const done = await cart.complete();
        expect(done.type).toBe("order");
        expect(await cart.complete()).toMatchObject({ type: "order", order: done.order });
        const payments = await orderPayments(container, done.order!.id);
        expect(payments).toHaveLength(1);
        expect(payments[0].captures).toHaveLength(1);
        expect(payments[0].data).toMatchObject({
          bank_tran_id: `bank-${ref}`,
          val_id: `val-${ref}`,
        });
        expect(JSON.stringify(payments)).not.toContain(CARD_NO);
        expect(new Set(ssl.hosts)).toEqual(new Set([SSL_SANDBOX]));
      });

      it("live mode calls the live host", async () => {
        await switchOn({ mode: "live" });
        await startedCart();
        expect(new Set(ssl.hosts)).toEqual(new Set([SSL_LIVE]));
      });

      it.each([["FAILED"], ["CANCELLED"], ["EXPIRED"], ["UNATTEMPTED"]])(
        "%s at the gateway: no order, and the cart can pay another way",
        async (status) => {
          await switchOn();
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status, amount: cart.total });
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("error");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
          expect((await cart.complete()).type).toBe("order");
        },
      );

      it("a payment for another amount or currency is not accepted, and staff are told", async () => {
        await switchOn();
        const { cart, ref } = await startedCart();
        ssl.attempt(ref, { status: "VALID", amount: "10.00" });
        expect((await cart.complete()).type).toBe("refused");
        expect(logged()).toContain("PAID WITH A DIFFERENT AMOUNT OR CURRENCY");

        const other = await startedCart();
        ssl.attempt(other.ref, { status: "VALID", amount: other.cart.total, currency: "USD" });
        expect((await other.cart.complete()).type).toBe("refused");
      });

      it("the gateway times out: the payment stays open and is confirmed on the next check", async () => {
        await switchOn();
        const { cart, ref } = await startedCart();
        ssl.attempt(ref, { status: "VALID", amount: cart.total });
        ssl.state.failNext.set("merchantTransIDvalidationAPI.php", "lost");
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");
        expect(logged()).toContain("payment check failed: SSLCOMMERZ did not answer");
        expect((await cart.complete()).type).toBe("order");
      });

      it("the store password is never logged and never returned by the API", async () => {
        await switchOn();
        await paidOrder();
        ssl.state.down = true;
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        const view = await api.get("/admin/integrations/sslcommerz", { headers: owner });
        expect(logged()).toContain("[payments] sslcommerz: could not start a payment");
        expect(logged()).not.toContain(SSL_KEYS.store_password);
        expect(JSON.stringify(view.data)).not.toContain(SSL_KEYS.store_password);
      });

      describe("IPN", () => {
        it("a signed IPN places the order when the shopper never comes back; a replay changes nothing", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          const orderId = await orderFromIpn(cart.cartId);
          expect(orderId).toBeTruthy();

          // The same notification again, and the shopper's late return: one order, one capture.
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          await sleep(8_000);
          expect(await cart.complete()).toMatchObject({ type: "order", order: { id: orderId } });
          const payments = await orderPayments(container, orderId!);
          expect(payments).toHaveLength(1);
          expect(payments[0].captures).toHaveLength(1);
        });

        it("a signed IPN is kept once; for a paid session it asks nothing", async () => {
          await switchOn();
          // The usual order of things: the shopper comes back first, the IPN arrives after.
          const { ref, orderId } = await paidOrder();
          const before = queries();
          const body = ssl.ipn(ref, "VALID");
          for (let i = 0; i < 3; i++) expect((await postIpn(body)).status).toBe(200);
          // The outcome is written after the count: wait for both.
          const done = ([kept]: Awaited<ReturnType<typeof events>>) =>
            kept?.deliveries === 3 && kept.outcome !== null;
          for (let i = 0; i < 40 && !done(await events(ref)); i++) await sleep(500);

          const kept = await events(ref);
          expect(kept).toHaveLength(1);
          expect(kept[0]).toMatchObject({
            source: "payment:sslcommerz",
            reference: ref,
            deliveries: 3,
            outcome: "unchanged",
          });
          // The allowed fields and nothing else: no card, bank or signature.
          expect(Object.keys(kept[0].payload).sort()).toEqual([
            "amount",
            "bank_tran_id",
            "currency",
            "risk_level",
            "status",
            "tran_date",
            "tran_id",
            "val_id",
          ]);
          expect(JSON.stringify(kept)).not.toContain(CARD_NO);
          expect(JSON.stringify(kept)).not.toContain(SSL_KEYS.store_password);
          // Already paid: SSLCOMMERZ is not asked again, and the order has its one capture.
          expect(queries()).toBe(before);
          const payments = await orderPayments(container, orderId);
          expect(payments).toHaveLength(1);
          expect(payments[0].captures).toHaveLength(1);
        });

        it("the same IPN again still places the order when the first try could not reach SSLCOMMERZ", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          const body = ssl.ipn(ref, "VALID");
          ssl.state.down = true;
          expect((await postIpn(body)).status).toBe(200);
          await sleep(9_000);
          expect(await orderOf(cart.cartId)).toBeUndefined();
          expect(await events(ref)).toMatchObject([{ deliveries: 1, outcome: "failed" }]);
          ssl.state.down = false;
          // SSLCOMMERZ sends it again: a replay of an unsettled payment is not thrown away.
          expect((await postIpn(body)).status).toBe(200);
          expect(await orderFromIpn(cart.cartId)).toBeTruthy();
          expect(await events(ref)).toMatchObject([{ deliveries: 2, outcome: "updated" }]);
        });

        it("fields nobody signed make no second row and are not kept", async () => {
          await switchOn();
          const { ref } = await paidOrder();
          const body = ssl.ipn(ref, "VALID");
          for (const extra of ["", "&junk=1", "&junk=2"]) {
            expect((await postIpn(body + extra)).status).toBe(200);
          }
          for (let i = 0; i < 40 && (await events(ref))[0]?.deliveries !== 3; i++) await sleep(500);
          const kept = await events(ref);
          expect(kept).toHaveLength(1);
          expect(kept[0].deliveries).toBe(3);
          expect(kept[0].payload).not.toHaveProperty("junk");
        });

        it("paid, but the server stopped before the order was made: the IPN places it, once", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          // What is in the database when the server stops there: a captured payment, no order.
          await container.resolve(Modules.PAYMENT).authorizePaymentSession(`payses_${ref}`, {});
          expect(await orderOf(cart.cartId)).toBeUndefined();
          const body = ssl.ipn(ref, "VALID");
          expect((await postIpn(body)).status).toBe(200);
          const orderId = await orderFromIpn(cart.cartId);
          expect(orderId).toBeTruthy();
          expect(logged()).toContain(`payment ${ref} was taken but has no order: placing it now`);

          expect((await postIpn(body)).status).toBe(200);
          for (let i = 0; i < 40 && (await events(ref))[0]?.deliveries !== 2; i++) await sleep(500);
          expect(await events(ref)).toMatchObject([{ deliveries: 2, outcome: "updated" }]);
          expect(await cart.complete()).toMatchObject({ type: "order", order: { id: orderId } });
          const payments = await orderPayments(container, orderId!);
          expect(payments).toHaveLength(1);
          expect(payments[0].captures).toHaveLength(1);
        });

        it("once staff were told to refund it, neither a repeated IPN nor the shopper's return places the order", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          // Taken, and the server stopped before the order was made.
          await container
            .resolve(Modules.PAYMENT)
            .authorizePaymentSession(`payses_${ref}`, {} as never);
          const broken = jest
            .spyOn(container.resolve(Modules.ORDER), "createOrders" as never)
            .mockRejectedValue(new Error("order could not be created") as never);
          const told = () => logged().match(/REFUND NEEDED BY HAND/g)?.length ?? 0;
          const notified = async (deliveries: number) => {
            await postIpn(ssl.ipn(ref, "VALID"));
            for (let i = 0; i < 40; i++) {
              const [event] = await events(ref);
              if (event?.deliveries === deliveries && event.outcome) break;
              await sleep(500);
            }
            await sleep(3_000);
          };
          await notified(1);
          expect(broken).toHaveBeenCalled();
          expect(told()).toBe(1);
          await notified(2);
          expect((await cart.complete()).type).toBe("refused");

          // The shop works again: the money is on its way back, so there is still no order.
          broken.mockRestore();
          const asked = queries();
          await notified(3);
          for (let i = 0; i < 2; i++) expect((await cart.complete()).type).toBe("refused");
          expect(await orderOf(cart.cartId)).toBeUndefined();
          expect(told()).toBe(1);
          expect(queries()).toBe(asked);

          // Staff see it once, as a payment without an order.
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            raw: (sql: string, bindings: unknown[]) => Promise<{ rows: unknown[] }>;
          };
          const audit = await pg.raw(
            `select after ->> 'amount' as amount from audit_entry
              where action = 'payment.refund_needed' and entity_id = ?`,
            [`payses_${ref}`],
          );
          expect(audit.rows).toEqual([{ amount: cart.total }]);
          await pg.raw(
            `update payment set captured_at = now() - interval '20 minutes' where payment_session_id = ?`,
            [`payses_${ref}`],
          );
          const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
          expect(data.payments).toMatchObject([
            { reference: ref, amount: Number(cart.total), order: null },
          ]);
          expect(data.notes).toEqual([]);
        });

        it("a payment that was given back gets no order from a late IPN", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          const payments = container.resolve(Modules.PAYMENT);
          const taken = await payments.authorizePaymentSession(`payses_${ref}`, {});
          await payments.cancelPayment(taken!.id);
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          await sleep(8_000);
          expect(await events(ref)).toMatchObject([{ outcome: "unchanged" }]);
          expect(await orderOf(cart.cartId)).toBeUndefined();
        });

        it("a signed IPN for a payment the shop no longer has is kept and staff are told", async () => {
          await switchOn();
          const ref = "0".repeat(26);
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          for (let i = 0; i < 40 && !(await events(ref)).length; i++) await sleep(500);
          await sleep(1_000);
          expect(await events(ref)).toMatchObject([{ outcome: "unmatched" }]);
          expect(queries()).toBe(0);
          expect(logged()).toContain(`for a payment the shop no longer has, reference ${ref}`);
          // One entry for staff, however often it is sent.
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          await sleep(6_000);
          const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
          expect(data.notes).toMatchObject([{ kind: "payment_not_saved", reference: ref }]);
          expect(logged().split("REFUND NEEDED BY HAND")).toHaveLength(2);
        });

        it("an IPN never refunds: not when the order cannot be created, not for a paid order", async () => {
          await switchOn({ refund_api: "on" });
          const { cart, ref } = await startedCart();
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          const broken = jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValue(new Error("order could not be saved"));
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          for (let i = 0; i < 60 && !logged().includes("REFUND NEEDED BY HAND"); i++)
            await sleep(500);
          expect(broken).toHaveBeenCalled();
          expect(logged()).toContain(
            `REFUND NEEDED BY HAND: send ${cart.total} BDT from the merchant panel for reference ${ref}`,
          );
          broken.mockRestore();

          const paid = await paidOrder();
          for (const status of ["VALID", "FAILED", "CANCELLED"]) {
            expect((await postIpn(ssl.ipn(paid.ref, status))).status).toBe(200);
          }
          await sleep(8_000);
          expect(ssl.requests.filter((r) => /refund/.test(JSON.stringify(r)))).toHaveLength(0);
          expect(ssl.state.refunds).toHaveLength(0);
          expect((await orderPayments(container, paid.orderId))[0].refunds).toHaveLength(0);
        });

        it("a tampered or wrongly signed IPN is dropped before the gateway is asked", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          // Even with the money really there, a notification we cannot trust starts nothing.
          ssl.attempt(ref, { status: "VALID", amount: cart.total });
          const before = queries();
          const forged = [
            ssl.ipn(ref, "VALID", { change: { amount: "1.00" } }),
            ssl.ipn(ref, "FAILED", { change: { status: "VALID" } }),
            ssl.ipn(ref, "VALID", { password: "not-the-store-password" }),
            ssl.ipn(ref, "VALID", { change: { verify_sign: "" } }),
            new URLSearchParams({ status: "VALID", tran_id: ref }).toString(),
          ];
          for (const body of forged) expect((await postIpn(body)).status).toBe(200);
          await sleep(9_000);
          expect(await orderOf(cart.cartId)).toBeUndefined();
          expect(queries()).toBe(before);
          expect(await events(ref)).toHaveLength(0);
          expect(logged()).toContain("without a valid signature was dropped");
          // Five forged notifications, one line: the log cannot be flooded.
          expect(logged().match(/without a valid signature was dropped/g)).toHaveLength(1);
          expect((await cart.session()).status).toBe("pending");
        });

        it("a signed IPN for a payment the gateway does not confirm places no order", async () => {
          await switchOn();
          const { cart, ref } = await startedCart();
          for (const status of ["FAILED", "CANCELLED", "EXPIRED", "UNATTEMPTED"]) {
            expect((await postIpn(ssl.ipn(ref, status))).status).toBe(200);
          }
          const outcomes = async () => (await events(ref)).map((e) => e.outcome);
          for (let i = 0; i < 40 && (await outcomes()).filter(Boolean).length < 4; i++)
            await sleep(500);
          expect(await outcomes()).toEqual(Array(4).fill("ignored"));
          // Signed VALID (a replay of somebody's old notification), but the gateway says unpaid.
          expect((await postIpn(ssl.ipn(ref, "VALID"))).status).toBe(200);
          await sleep(8_000);
          for (let i = 0; i < 20 && (await orderOf(cart.cartId)); i++) await sleep(500);
          expect(await orderOf(cart.cartId)).toBeUndefined();
        });
      });

      describe("refunds", () => {
        it("by hand unless switched on: recorded, staff are told, SSLCOMMERZ is not asked", async () => {
          await switchOn();
          const { payment } = await paidOrder();
          const before = queries();
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect(logged()).toContain("REFUND NEEDED BY HAND: send 500.00 BDT");
          expect(queries()).toBe(before);
        });

        it("through SSLCOMMERZ: each refund has its own id and keeps the gateway's reference", async () => {
          await switchOn({ refund_api: "on" });
          const { cart, ref, orderId, payment } = await paidOrder();
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect((await refund(payment.id, Number(cart.total) - 500)).status).toBe(200);
          expect(ssl.state.refunds.map((r) => [r.tran_id, r.amount])).toEqual([
            [ref, "500.00"],
            [ref, (Number(cart.total) - 500).toFixed(2)],
          ]);
          // Each refund has its own id, letters and digits, never reused.
          const ids = ssl.state.refunds.map((r) => r.refund_trans_id);
          expect(ids.every((id) => /^R[0-9A-F]{24}$/.test(id))).toBe(true);
          expect(new Set(ids).size).toBe(2);
          const [after] = await orderPayments(container, orderId);
          expect(after.refunds).toHaveLength(2);
          expect(refundRefs(after)).toEqual(ssl.state.refunds.map((r) => r.refund_ref_id).sort());
          // Medusa itself refuses to refund more than was captured: the gateway is not asked.
          expect((await refund(payment.id, 1)).status).toBe(400);
          expect(ssl.state.refunds).toHaveLength(2);
        });

        it("refused by SSLCOMMERZ: nothing is recorded and staff see why", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          ssl.state.refundsRefused = true;
          const res = await refund(payment.id, 500);
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).toContain("Refund is not enabled for this store");
          expect(logged()).toContain("REFUND NOT SENT");
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);
        });

        const REFUND = "merchantTransIDvalidationAPI.php";
        /** Refund requests, not the queries about one. */
        const sent = () => ssl.sent(REFUND).filter((r) => r.query.get("refund_trans_id")).length;
        const sql = (query: string, bindings: unknown[]) =>
          (
            container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw: (q: string, b: unknown[]) => Promise<unknown>;
            }
          ).raw(query, bindings);
        const ageRefunds = (paymentId: string, seconds: number) =>
          sql(
            `update refund set updated_at = now() - make_interval(secs => ?::int) where payment_id = ?`,
            [seconds, paymentId],
          );

        it("no answer: outcome unknown, nothing more is sent; staff record it from the merchant panel", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          // SSLCOMMERZ took the request, and its answer never arrived.
          ssl.state.failNext.set(REFUND, "lost");
          const first = await refund(payment.id, 500);
          expect(first.status).toBeGreaterThanOrEqual(400);
          const told = JSON.stringify(first.data);
          expect(told).toContain("it is not known whether the refund of 500.00 BDT was sent");
          expect(told).toContain("আগে মার্চেন্ট প্যানেল দেখুন");
          expect(told).toContain("answer on the order queue page");
          expect(told).not.toContain("bKash");
          expect(logged()).toContain("REFUND OUTCOME UNKNOWN");
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          // However often it is tried again, and for whatever amount: SSLCOMMERZ is not called.
          const asked = ssl.requests.length;
          for (const amount of [500, 500, 300]) {
            expect((await refund(payment.id, amount)).status).toBeGreaterThanOrEqual(400);
          }
          expect(ssl.requests).toHaveLength(asked);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          // Staff saw it in the panel and say so. Then a new refund goes out.
          const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
          await api.post(
            `/admin/unsettled-payments/${payment.id}/refunds/${data.unclear_refunds[0].id}/answer`,
            { sent: true, refund_reference: "PANEL9" },
            { headers: owner },
          );
          expect((await refund(payment.id, 300)).status).toBe(200);
          expect(new Set(ssl.state.refunds.map((r) => r.refund_trans_id)).size).toBe(2);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(2);
        });

        it("sent by SSLCOMMERZ, but Medusa could not save it: staff record it on the order queue page", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const { paymentService_ } = container.resolve(Modules.PAYMENT) as unknown as {
            paymentService_: { update: () => Promise<unknown> };
          };
          jest.spyOn(paymentService_, "update").mockRejectedValueOnce(new Error("database gone"));
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          expect(sent()).toBe(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          const other = await refund(payment.id, 300);
          expect(other.status).toBe(400);
          expect(other.data.message).toContain("already sent an earlier refund of 500.00 BDT");
          expect((await refund(payment.id, 500)).status).toBe(400);
          const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
          const [open] = data.unclear_refunds;
          expect(open.refund_reference).toBe(ssl.state.refunds[0]!.refund_ref_id);
          await api.post(
            `/admin/unsettled-payments/${payment.id}/refunds/${open.id}/answer`,
            { sent: true, refund_reference: open.refund_reference },
            { headers: owner },
          );
          expect(sent()).toBe(1);
          const [after] = await orderPayments(container, orderId);
          expect(refundRefs(after)).toEqual([ssl.state.refunds[0]!.refund_ref_id]);
        });

        it("a refund still pending stops any other, whatever its age", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          await sql(
            `insert into refund (id, payment_id, amount, raw_amount, status, metadata)
             values ('ref_cut', ?, 500, '{"value":"500","precision":20}', 'pending', ?::jsonb)`,
            [payment.id, JSON.stringify({ gateway: { state: "sending", request_id: "RCUT" } })],
          );
          await ageRefunds(payment.id, 300);
          for (const amount of [500, 300]) {
            expect((await refund(payment.id, amount)).data.code).toBe("refund_running");
          }
          // Long after, the server must have stopped: unclear, so still nothing is sent.
          await ageRefunds(payment.id, 3600);
          for (const amount of [300, 500, 500]) {
            expect((await refund(payment.id, amount)).status).toBeGreaterThanOrEqual(400);
          }
          expect(sent()).toBe(0);
        });

        it("the browser hangs up while SSLCOMMERZ works: the same refund again is refused", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          const real = global.fetch;
          let answer!: () => void;
          let asked!: () => void;
          const answering = new Promise<void>((resolve) => (answer = resolve));
          const asking = new Promise<void>((resolve) => (asked = resolve));
          // Not a spy: the mock gateway already is one.
          global.fetch = async (url, init) => {
            if (String(url).includes("refund_trans_id=")) {
              asked();
              await answering;
            }
            return real(url, init);
          };
          const browser = new AbortController();
          const first = api
            .post(
              `/admin/payments/${payment.id}/refund`,
              { amount: 500 },
              { headers: owner, signal: browser.signal },
            )
            .catch(() => "gone");
          await asking;
          browser.abort();
          expect(await first).toBe("gone");
          await sleep(300);
          await ageRefunds(payment.id, 70); // no longer the double click of a minute
          const again = refund(payment.id, 500);
          await sleep(1500);
          answer();
          expect((await again).status).toBe(409);
          global.fetch = real;
          expect(ssl.state.refunds).toHaveLength(1);
        });

        it("a double click, or two staff members at once: one refund, one request", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const both = await Promise.all([refund(payment.id, 300), refund(payment.id, 300)]);
          expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(ssl.state.refunds).toHaveLength(1);
          const [after] = await orderPayments(container, orderId);
          expect(refundRefs(after)).toEqual([ssl.state.refunds[0]!.refund_ref_id]);
        });

        it("an accepted refund that SSLCOMMERZ's answers do not tie to this payment is not recorded", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          ssl.state.refundQueryAnswer = { tran_id: "SOMEONE-ELSES" };
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);
          expect(logged()).toContain("REFUND OUTCOME UNKNOWN");
        });
      });
    });
  },
});
