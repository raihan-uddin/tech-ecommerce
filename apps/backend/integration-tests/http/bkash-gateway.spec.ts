import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import {
  BKASH_KEYS,
  BKASH_LIVE,
  BKASH_SANDBOX,
  mockBkash,
  PAYER_WALLET,
} from "../helpers/bkash-mock";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// bKash tokenised checkout v2 (#500) against a mock gateway on this machine that follows
// https://developer.bka.sh/docs. No request leaves the test; the keys are fakes.

const PROVIDER = "pp_bkash_default";
const [client] = loadAllClients();

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("bKash against the mock gateway (#500)", () => {
      let bk: Awaited<ReturnType<typeof mockBkash>>;
      let container: MedusaContainer;
      let owner: { authorization: string };
      /** Every line the backend logged in this test, at any level. */
      let logged: () => string;

      beforeEach(async () => {
        container = getContainer();
        bk = await mockBkash();
        resetBkashTokens();
        resetRateLimits();
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const spies = (["error", "warn", "info"] as const).map((l) => jest.spyOn(logger, l));
        logged = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join("\n");
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
      });
      afterEach(async () => {
        await bk.close();
        jest.restoreAllMocks();
      });

      const save = (values: Record<string, string>) =>
        api.post("/admin/integrations/bkash", { values }, { headers: owner });
      /** The owner enters the keys and switches bKash on in an installed store. */
      const switchOn = async (extra: Record<string, string> = {}) => {
        await seedStore(container, client!);
        await save({ enabled: "on", mode: "sandbox", ...BKASH_KEYS, ...extra });
      };
      /** A cart whose shopper approved the payment on bKash's page and came back. */
      const paidOrder = async () => {
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        const done = await cart.complete();
        expect(done.type).toBe("order");
        const [payment] = await orderPayments(container, done.order!.id);
        return { cart, orderId: done.order!.id, payment };
      };
      /** The audit actions written for a payment's refunds, oldest first. */
      const audited = async (payment: { payment_session_id: string }) => {
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (sql: string, bindings: unknown[]) => Promise<{ rows: { action: string }[] }>;
        };
        const { rows } = await pg.raw(
          `select action from audit_entry where entity_type = 'payment' and entity_id = ? order by chain_seq`,
          [payment.payment_session_id],
        );
        return rows.map((r) => r.action);
      };
      const refund = (paymentId: string, amount: number) =>
        api.post(
          `/admin/payments/${paymentId}/refund`,
          { amount },
          { headers: owner, validateStatus: () => true },
        );

      it("is off until switched on with every key: hidden, and no payment can start", async () => {
        await seedStore(container, client!);
        const cart = await gatewayCart(api, container);
        expect(await cart.methods()).toEqual(["cod"]);
        expect((await cart.startPayment(PROVIDER)).status).toBeGreaterThanOrEqual(400);

        // Keys without the switch change nothing.
        await save({ mode: "sandbox", ...BKASH_KEYS });
        expect(await cart.methods()).toEqual(["cod"]);
        expect((await cart.startPayment(PROVIDER)).status).toBeGreaterThanOrEqual(400);
        expect(bk.requests).toHaveLength(0);

        await save({ enabled: "on" });
        expect(await cart.methods()).toEqual(["cod", "bkash"]);
      });

      it("paid: executed once for the cart's own total; a second callback changes nothing", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        // Nothing the browser sends decides the amount, the reference or the payment id.
        const started = await cart.startPayment(PROVIDER, {
          amount: "1.00",
          payment_id: "SOMEONE-ELSES-PAYMENT",
        });
        expect(started.status).toBe(200);
        const { id, payment } = bk.only();
        expect(payment.amount).toBe(cart.total);
        expect((await cart.session()).data).toMatchObject({ payment_id: id, amount: cart.total });

        // Opening the return address with status=success before approving places no order
        // (and uses up the payment id, as bKash documents).
        expect((await cart.complete()).type).toBe("refused");

        await cart.startPayment(PROVIDER);
        const second = [...bk.state.payments.values()][1]!;
        second.approved = true;
        const done = await cart.complete();
        expect(done.type).toBe("order");
        const again = await cart.complete();
        expect(again).toMatchObject({ type: "order", order: { id: done.order!.id } });

        const payments = await orderPayments(container, done.order!.id);
        expect(payments).toHaveLength(1);
        expect(payments[0].captures).toHaveLength(1);
        expect(Number(payments[0].amount)).toBe(Number(cart.total));
        expect(payments[0].data.trx_id).toBe(second.trxId);
        expect(second.executes).toBe(1);
        expect(JSON.stringify(payments)).not.toContain(PAYER_WALLET);
        // One token for everything (bKash allows two grants an hour), sandbox host only.
        expect(bk.state.grants).toBe(1);
        expect(new Set(bk.hosts)).toEqual(new Set([BKASH_SANDBOX]));
      });

      it("live mode calls the live host", async () => {
        await switchOn({ mode: "live" });
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment(PROVIDER)).status).toBe(200);
        expect(new Set(bk.hosts)).toEqual(new Set([BKASH_LIVE]));
      });

      it("cancelled or failed on bKash's page: no order, and the cart can pay another way", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("error");
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
      });

      it("an expired payment id (older than 24 hours) is never taken as paid", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.expired = true;
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).not.toBe("captured");
        // The shopper starts again and pays.
        await cart.startPayment(PROVIDER);
        [...bk.state.payments.values()][1]!.approved = true;
        expect((await cart.complete()).type).toBe("order");
      });

      it("a payment for another amount is not accepted, and staff are told", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        bk.state.reportAmount = "1.00";
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("error");
        expect(logged()).toContain("PAID WITH A DIFFERENT AMOUNT OR CURRENCY");
      });

      it("execute times out after taking the money: Query Payment settles it, once", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        bk.state.failNext.set("/payment/execute", "lost");
        const done = await cart.complete();
        expect(done.type).toBe("order");
        expect(bk.only().executes).toBe(1);
        expect(await orderPayments(container, done.order!.id)).toHaveLength(1);
      });

      it("bKash down: the payment stays open and is confirmed when it is back", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        bk.state.down = true;
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");
        bk.state.down = false;
        expect((await cart.complete()).type).toBe("order");
      });

      it("the keys are never logged and never returned by the API", async () => {
        await switchOn();
        await paidOrder();
        bk.state.down = true;
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        const view = await api.get("/admin/integrations/bkash", { headers: owner });
        const secrets = [BKASH_KEYS.password, BKASH_KEYS.app_key, BKASH_KEYS.app_secret];
        for (const secret of secrets) {
          expect(logged()).not.toContain(secret);
          expect(JSON.stringify(view.data)).not.toContain(secret);
        }
        expect(logged()).toContain("[payments] bkash: could not start a payment");
      });

      describe("refunds", () => {
        it("by hand unless switched on: recorded, staff are told, bKash is not called", async () => {
          await switchOn();
          const { payment } = await paidOrder();
          const res = await refund(payment.id, 500);
          expect(res.status).toBe(200);
          expect(logged()).toContain("REFUND NEEDED BY HAND: send 500.00 BDT");
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
        });

        it("through bKash: partial refunds reach bKash and keep its reference; never above the payment", async () => {
          await switchOn({ refund_api: "on" });
          const { cart, orderId, payment } = await paidOrder();
          expect((await refund(payment.id, 500)).status).toBe(200);
          const [sent] = bk.sent("/refund/payment/transaction");
          expect(JSON.parse(sent!.body)).toEqual({
            paymentId: bk.only().id,
            trxId: bk.only().trxId,
            refundAmount: "500.00",
            sku: payment.data.ref,
            reason: "Order refund",
          });
          const rest = Number(cart.total) - 500;
          expect((await refund(payment.id, rest)).status).toBe(200);

          const [after] = await orderPayments(container, orderId);
          expect(after.refunds.map((r: { amount: number }) => Number(r.amount))).toEqual(
            expect.arrayContaining([500, rest]),
          );
          expect(after.data.refunds).toEqual(
            bk.only().refunds.map((r) => ({
              refund_trx_id: r.refundTrxId,
              amount: r.refundAmount,
              key: expect.any(String),
            })),
          );
          expect(logged()).not.toContain("REFUND NEEDED BY HAND");

          // Medusa itself refuses to refund more than was captured: bKash is not asked.
          expect((await refund(payment.id, 1)).status).toBe(400);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(2);
        });

        it("refused by bKash: nothing is recorded and staff see why", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          // A coupon payment: bKash allows less than the paid amount (maxRefundableAmount).
          bk.state.maxRefundable = "100.00";
          const res = await refund(payment.id, 500);
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).toContain("bKash refused the refund (code 2072)");
          expect(logged()).toContain("REFUND NOT SENT");
          const [after] = await orderPayments(container, orderId);
          expect(after.refunds).toHaveLength(0);
          expect(after.data.refunds).toBeUndefined();
        });

        it("no answer after bKash sent it: Refund Status confirms it, so it is recorded once", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          expect((await refund(payment.id, 500)).status).toBe(200);
          // Asked before sending, and again after the lost answer.
          expect(bk.sent("/refund/payment/status")).toHaveLength(2);
          expect(bk.only().refunds).toHaveLength(1);
          const [after] = await orderPayments(container, orderId);
          expect(after.refunds).toHaveLength(1);
          expect(after.data.refunds[0].refund_trx_id).toBe(bk.only().refunds[0]!.refundTrxId);
        });

        it("no answer and nothing sent: unknown, not recorded; the same refund again asks bKash first and sends it once", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "drop");
          const first = await refund(payment.id, 500);
          expect(first.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(first.data)).toContain(
            "it is not known whether the refund of 500.00 BDT was sent",
          );
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);
          expect(bk.only().refunds).toHaveLength(0);

          const statusCalls = bk.sent("/refund/payment/status").length;
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect(bk.sent("/refund/payment/status").length).toBe(statusCalls + 1);
          expect(bk.only().refunds).toHaveLength(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(1);
        });

        it("answer lost and Refund Status down: outcome unknown, other refunds blocked, the retry adopts bKash's refund and never pays twice", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          bk.state.statusDownAfterRefund = true;
          const first = await refund(payment.id, 500);
          expect(first.status).toBeGreaterThanOrEqual(400);
          // Staff are told the truth in both languages: unknown, check the panel, not "try again".
          const told = JSON.stringify(first.data);
          expect(told).toContain("it is not known whether the refund of 500.00 BDT was sent");
          expect(told).toContain("Check the merchant panel first");
          expect(told).toContain("আগে মার্চেন্ট প্যানেল দেখুন");
          expect(told).not.toContain("was not sent");
          expect(logged()).toContain("REFUND OUTCOME UNKNOWN");
          // bKash did send it; admin does not show it yet.
          expect(bk.only().refunds).toHaveLength(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          // Any other refund of this payment is refused without asking bKash for money.
          const other = await refund(payment.id, 300);
          expect(other.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(other.data)).toContain("An earlier refund of 500.00 BDT");
          // The same refund while Refund Status is still down: still unknown, still nothing sent.
          bk.state.failNext.set("/refund/payment/status", "drop");
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);

          // Refund Status answers: the refund bKash sent is recorded, and no second one goes out.
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);
          expect(bk.only().refunds).toHaveLength(1);
          const [after] = await orderPayments(container, orderId);
          expect(after.refunds).toHaveLength(1);
          expect(after.data.refunds).toEqual([
            expect.objectContaining({ refund_trx_id: bk.only().refunds[0]!.refundTrxId }),
          ]);
          // Settled: other refunds go through again.
          expect((await refund(payment.id, 300)).status).toBe(200);
          expect(bk.only().refunds).toHaveLength(2);

          expect(await audited(payment)).toEqual(
            expect.arrayContaining([
              "payment.refund_unknown",
              "payment.refund_blocked",
              "payment.refund_unknown",
            ]),
          );
        });

        it("an unknown refund settled by hand from the panel no longer blocks, and is not sent again", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          bk.state.statusDownAfterRefund = true;
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          await save({ refund_api: "off" });
          expect((await refund(payment.id, 500)).status).toBe(200);
          await save({ refund_api: "on" });
          expect((await refund(payment.id, 300)).status).toBe(200);
          expect(bk.only().refunds.map((r) => r.refundAmount)).toEqual(["500.00", "300.00"]);
        });

        it("a refund bKash holds and the shop does not know stops another amount; staff are told in both languages", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.only().refunds.push({
            refundTrxId: "PANEL1",
            refundAmount: "500.00",
            completedTime: "2026-12-24T10:00:00:000",
          });
          const other = await refund(payment.id, 300);
          expect(other.status).toBeGreaterThanOrEqual(400);
          const told = JSON.stringify(other.data);
          expect(told).toContain("a refund of 500.00 BDT that the shop has no record of");
          expect(told).toContain("Check the merchant panel");
          expect(told).toContain("মার্চেন্ট প্যানেল দেখুন");
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
          const [after] = await orderPayments(container, orderId);
          expect(after.data.refunds[0].refund_trx_id).toBe("PANEL1");
          expect(await audited(payment)).toEqual(["payment.refund_failed"]);
        });

        it("two refunds of one payment at the same moment: one after the other, each with its own bKash refund", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const both = await Promise.all([refund(payment.id, 300), refund(payment.id, 300)]);
          expect(both.map((r) => r.status)).toEqual([200, 200]);
          expect(bk.only().refunds).toHaveLength(2);
          const [after] = await orderPayments(container, orderId);
          expect(after.refunds).toHaveLength(2);
          const ids = after.refunds
            .map(
              (r: { metadata: { gateway: { refund_trx_id: string } } }) =>
                r.metadata.gateway.refund_trx_id,
            )
            .sort();
          expect(ids).toEqual(
            bk
              .only()
              .refunds.map((r) => r.refundTrxId)
              .sort(),
          );
          expect(new Set(ids).size).toBe(2);
        });

        it("refused, and refunds nobody on staff asked for, are in the audit log", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          // A refund staff asked for and bKash sent is in the log as the request itself (#294).
          expect((await refund(payment.id, 20)).status).toBe(200);
          bk.state.maxRefundable = "100.00";
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          // What Medusa does when a paid cart cannot become an order: a refund with no staff
          // request behind it.
          await container
            .resolve(Modules.PAYMENT)
            .refundPayment({ payment_id: payment.id, amount: 50 });
          expect(await audited(payment)).toEqual(["payment.refund_failed", "payment.refund_auto"]);
        });
      });
    });
  },
});
