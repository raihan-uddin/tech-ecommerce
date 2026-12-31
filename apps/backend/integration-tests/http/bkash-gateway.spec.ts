import { readFileSync } from "node:fs";
import { join } from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { WorkflowManager } from "@medusajs/framework/orchestration";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ApiKeyType, ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { cancelOrderWorkflow, cancelOrderWorkflowId } from "@medusajs/medusa/core-flows";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { whileNoRefundIsOpen } from "../../src/lib/payments/gateway-refunds";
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
import { customerCancelOrderWorkflow } from "../../src/workflows/orders/customer-cancel";
import { expirePickupHoldWorkflow } from "../../src/workflows/orders/expire-pickup-hold";
import { loadAllClients } from "../helpers/clients";
import { recordAdvance } from "../helpers/checkout";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { openEdit } from "../helpers/order-edit";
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
      /** bKash no longer knows the cart's payment; `data` changes what the shop kept with it. */
      const expire = async (
        cart: Awaited<ReturnType<typeof gatewayCart>>,
        data: Record<string, unknown> = {},
      ) => {
        const session = await cart.session();
        bk.state.payments.get(session.data.payment_id)!.expired = true;
        const created_at = new Date(Date.now() - 25 * 3600_000).toISOString();
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw(sql: string, bindings: unknown[]): Promise<unknown>;
        };
        await pg.raw("update payment_session set data = ?::jsonb where id = ?", [
          JSON.stringify({ ...session.data, created_at, ...data }),
          session.id,
        ]);
      };
      /** A cart whose shopper approved the payment on bKash's page and came back. */
      const paidOrder = async () => {
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        [...bk.state.payments.values()].at(-1)!.approved = true;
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

      /** Staff say on the order queue page what became of the payment's unclear refund. */
      const answerUnclear = async (
        paymentId: string,
        body: Record<string, unknown>,
        headers: object = owner,
      ) => {
        const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
        const open = data.unclear_refunds.find(
          (r: { payment_id: string }) => r.payment_id === paymentId,
        );
        return api.post(`/admin/unsettled-payments/${paymentId}/refunds/${open?.id}/answer`, body, {
          headers,
          validateStatus: () => true,
        });
      };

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
        await expire(cart);
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).not.toBe("captured");
        // The shopper starts again and pays.
        await cart.startPayment(PROVIDER);
        [...bk.state.payments.values()][1]!.approved = true;
        expect((await cart.complete()).type).toBe("order");
      });

      it("an expired payment can be cancelled, and the shopper pays again", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        await expire(cart);
        expect(await cart.cancel()).toBe("cancelled");
        expect((await cart.startPayment(PROVIDER)).status).toBe(200);
        [...bk.state.payments.values()][1]!.approved = true;
        expect((await cart.complete()).type).toBe("order");
      });

      it.each([
        ["still young", { created_at: new Date().toISOString() }],
        ["made with another key", { account: "another" }],
        ["perhaps confirmed before", { executed: true }],
      ])("bKash does not know a payment that is %s: it stays open, for staff", async (_n, data) => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        await expire(cart, data);
        expect(await cart.cancel()).toBe("unknown");
        expect((await cart.complete()).type).toBe("refused");
        const session = await cart.session();
        expect(session.status).toBe("pending");
        const noted = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ entity_id: session.id, action: "payment.unanswered" });
        expect(noted).toHaveLength(1);
      });

      it.each([
        ["got no answer", () => bk.state.failNext.set("/payment/execute", "drop")],
        [
          "was answered with 'already completed'",
          () => bk.state.answerNext.set("/payment/execute", { json: { externalCode: "2117" } }),
        ],
      ])(
        "a confirmation that %s: the cart is not free until bKash is sure",
        async (_n, arrange) => {
          await switchOn();
          const cart = await gatewayCart(api, container);
          await cart.startPayment(PROVIDER);
          arrange();
          // bKash still says Initiated, and may take the money yet.
          expect((await cart.complete()).type).toBe("refused");
          expect((await cart.session()).status).toBe("pending");
          expect(await cart.cancel()).toBe("unknown");
          expect((await cart.startPayment(COD_PROVIDER)).status).toBe(409);
          // After 24 hours nobody can pay with that id any more.
          const { data } = await cart.session();
          expect(data.executed).toBe(true);
          await expire(cart);
          bk.only().payment.expired = false;
          expect(await cart.cancel()).toBe("cancelled");
        },
      );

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

      /** What the shop asks before it offers the link to pay. */
      const ask = async (cart: Awaited<ReturnType<typeof gatewayCart>>) =>
        (await api.get(`/store/carts/${cart.cartId}/open-payment`, { headers: cart.headers })).data;
      const executes = () => bk.sent("/payment/execute").length;

      it("just started: the link of that payment is offered, and no second payment is made", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        const started = await cart.startPayment(PROVIDER);
        const link = started.data.payment_collection.payment_sessions[0].data.redirect_url;
        expect(link).toContain(bk.only().id);
        // The browser tests' mock backend answers with this same file.
        const recorded = join(__dirname, "../../../../e2e/mock/open-payment-started.json");
        expect(await ask(cart)).toEqual(JSON.parse(readFileSync(recorded, "utf8")));
        expect((await cart.startPayment(PROVIDER)).status).toBe(409);
        expect(await ask(cart)).toEqual({ status: "open" });
        expect((await cart.session()).data.redirect_url).toBe(link);
        expect(executes()).toBe(0);
        bk.only().payment.approved = true;
        expect((await cart.complete()).type).toBe("order");
        expect(executes()).toBe(1);
      });

      it.each(["drop", "lost"] as const)(
        "an execute without an answer (%s): never offered again, never sent again",
        async (how) => {
          await switchOn();
          const cart = await gatewayCart(api, container);
          await cart.startPayment(PROVIDER);
          bk.state.failNext.set("/payment/execute", "drop");
          expect((await cart.complete()).type).toBe("refused");
          const { id, payment } = bk.only();
          payment.approved = true;
          for (let i = 0; i < 2; i++) {
            expect(await ask(cart)).toEqual({ status: "unknown" });
            expect((await cart.complete()).type).toBe("refused");
            expect(await cart.cancel()).toBe("unknown");
            expect((await cart.startPayment(PROVIDER)).status).toBe(409);
          }
          expect(executes()).toBe(1);

          // The shopper goes on with a new cart: only its own payment is taken.
          const next = await gatewayCart(api, container);
          await next.startPayment(PROVIDER);
          const second = [...bk.state.payments.entries()].find(([key]) => key !== id)!;
          second[1].approved = true;
          expect((await next.complete()).type).toBe("order");
          const confirmed = bk
            .sent("/payment/execute")
            .map((r) => JSON.parse(r.body).paymentId as string);
          expect(confirmed).toEqual([id, second[0]]);

          if (how === "lost") {
            // The first execute got through after all: the order comes of it, without another.
            payment.trxId = "TRXLATE";
            expect(await ask(cart)).toEqual({ status: "settled" });
            expect((await cart.complete()).type).toBe("order");
          } else {
            await expire(cart);
            payment.expired = false;
            expect(await ask(cart)).toEqual({ status: "settled" });
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("error");
          }
          expect(executes()).toBe(2);
        },
      );

      it("bKash's 24 hours: bKash is asked once more before the payment counts as over", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        const { payment } = bk.only();
        const age = async (minutes: number) => {
          await expire(cart, { created_at: new Date(Date.now() - minutes * 60_000).toISOString() });
          payment.expired = false;
        };
        const queries = () => bk.sent("/query/payment").length;
        await age(24 * 60 - 5);
        expect(await ask(cart)).toEqual({ status: "open" });
        await age(24 * 60 + 1);
        bk.state.down = true;
        expect(await ask(cart)).toEqual({ status: "unknown" });
        bk.state.down = false;
        const before = queries();
        expect(await ask(cart)).toEqual({ status: "settled" });
        expect(queries()).toBe(before + 1);
        // Paid at the last moment: that is what bKash says then, and it becomes the order.
        payment.trxId = "TRXLAST";
        expect(await cart.cancel()).toBe("paid");
        expect((await cart.complete()).type).toBe("order");
      });

      it("bKash down before anything was sent: confirmed when it is back", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        resetBkashTokens(); // the login has to be renewed first
        bk.state.down = true;
        expect((await cart.complete()).type).toBe("refused");
        expect(executes()).toBe(0);
        bk.state.down = false;
        // Not asked again for a minute; nothing was sent, so the payment is as it was.
        expect((await cart.complete()).type).toBe("refused");
        expect(executes()).toBe(0);
        resetBkashTokens(); // the minute is over
        expect((await cart.complete()).type).toBe("order");
      });

      it("bKash down while confirming: the payment stays open, and bKash is only asked", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        bk.state.down = true;
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");
        bk.state.down = false;
        expect((await cart.complete()).type).toBe("refused");
        expect(executes()).toBe(1);
        bk.only().payment.trxId = "TRXLATE"; // it got through after all
        expect((await cart.complete()).type).toBe("order");
        expect(executes()).toBe(1);
      });

      it("bKash took the money and cannot report it yet: the next question places the order (issue 2268)", async () => {
        await switchOn();
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        bk.only().payment.approved = true;
        const late = { externalCode: "2033", errorMessageEn: "Transaction not found" };
        bk.state.answerNext.set("/query/payment", { json: late });
        expect((await cart.complete()).type).toBe("refused");
        expect((await cart.session()).status).toBe("pending");
        expect((await cart.complete()).type).toBe("order");
        expect(executes()).toBe(1);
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
          const { orderId, payment } = await paidOrder();
          // The order page says so, with the order id bKash's panel shows, until the API sends them.
          const byHand = async () =>
            (await api.get(`/admin/orders/${orderId}/refunds-by-hand`, { headers: owner })).data;
          expect(await byHand()).toEqual({
            payments: [{ gateway: "bKash", reference: payment.data.ref }],
            unsettled: 0,
          });
          const res = await refund(payment.id, 500);
          expect(res.status).toBe(200);
          expect(logged()).toContain("REFUND NEEDED BY HAND: send 500.00 BDT");
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
          await save({ refund_api: "on" });
          expect(await byHand()).toEqual({ payments: [], unsettled: 0 });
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
          // bKash's id is on each refund's row and nowhere else; the amount is the row's own.
          for (const r of bk.only().refunds) {
            const row = after.refunds.find(
              (x: { amount: number }) => Number(x.amount) === Number(r.refundAmount),
            );
            expect(row.metadata.gateway).toEqual({
              state: "sent",
              request_id: expect.stringMatching(/^R[0-9A-F]{24}$/),
              refund_trx_id: r.refundTrxId,
            });
          }
          expect(after.data.refunds).toBeUndefined();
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
          expect(after.refunds[0].metadata.gateway.refund_trx_id).toBe(
            bk.only().refunds[0]!.refundTrxId,
          );
        });

        it("no answer and nothing sent: however often it is tried again, nothing is sent; staff settle it from the panel", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "drop");
          const sendCalls = () => bk.sent("/refund/payment/transaction").length;
          const first = await refund(payment.id, 500);
          expect(first.status).toBeGreaterThanOrEqual(400);
          expect(sendCalls()).toBe(1);
          for (const amount of [500, 500, 300]) {
            const again = await refund(payment.id, amount);
            expect(again.status).toBeGreaterThanOrEqual(400);
            expect(JSON.stringify(again.data)).toContain("Check the merchant panel");
          }
          expect(sendCalls()).toBe(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          // Staff send it from the panel and say so.
          expect(
            (
              await answerUnclear(payment.id, {
                sent: true,
                refund_reference: "PANEL9",
                unlisted: true,
              })
            ).status,
          ).toBe(200);
          expect(sendCalls()).toBe(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(1);
        });

        it("answer lost and Refund Status down: outcome unknown, every other refund refused until staff answer, and never paid twice", async () => {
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
          expect(told).toContain("Do not send or enter another refund before that");
          expect(told).toContain("তার আগে আর কোনো রিফান্ড পাঠাবেন না");
          expect(told).not.toMatch(/refund exactly|আবার রিফান্ড করুন/i);
          expect(logged()).toContain("REFUND OUTCOME UNKNOWN");
          // bKash did send it; admin does not show it yet.
          expect(bk.only().refunds).toHaveLength(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          // Any other refund of this payment is refused without asking bKash for money.
          const other = await refund(payment.id, 300);
          expect(other.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(other.data)).toContain(
            "It is not known whether an earlier refund of 500.00 BDT",
          );
          // The same amount too, also when bKash could say by now that it sent it.
          expect(JSON.stringify((await refund(payment.id, 500)).data)).toContain(
            "It is not known whether an earlier refund of 500.00 BDT",
          );
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);

          // Staff find it in the panel: recorded, and no second one goes out.
          const reference = bk.only().refunds[0]!.refundTrxId;
          expect(
            (await answerUnclear(payment.id, { sent: true, refund_reference: reference })).status,
          ).toBe(200);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(1);
          // Settled: other refunds go through again.
          expect((await refund(payment.id, 300)).status).toBe(200);
          expect(bk.only().refunds).toHaveLength(2);

          expect(await audited(payment)).toEqual(
            expect.arrayContaining(["payment.refund_unknown", "payment.refund_blocked"]),
          );
        });

        it("an unknown refund settled by hand from the panel no longer blocks, and is not sent again", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          bk.state.statusDownAfterRefund = true;
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          expect(
            (
              await answerUnclear(payment.id, {
                sent: true,
                refund_reference: "PANEL9",
                unlisted: true,
              })
            ).status,
          ).toBe(200);
          expect((await refund(payment.id, 300)).status).toBe(200);
          expect(bk.only().refunds.map((r) => r.refundAmount)).toEqual(["500.00", "300.00"]);
        });

        it("the typed reference is not in bKash's list: a warning first, and saved only when staff are sure", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          bk.state.statusDownAfterRefund = true;
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          const saved = async () => (await orderPayments(container, orderId))[0].refunds.length;
          const yes = { sent: true, refund_reference: "TYPO1" };

          const warned = await answerUnclear(payment.id, yes);
          expect([warned.status, warned.data]).toEqual([200, { ok: false, warning: "not_listed" }]);
          expect(await saved()).toBe(0);
          expect(await audited(payment)).toEqual(["payment.refund_unknown"]);
          // The one it lists needs no second question, whatever its letters' case.
          const listed = bk.only().refunds[0]!.refundTrxId.toLowerCase();
          const right = await answerUnclear(payment.id, { ...yes, refund_reference: listed });
          expect([right.status, right.data]).toEqual([200, { ok: true }]);
          expect(await saved()).toBe(1);

          // A refund sent from the panel, on an order that was cancelled: the same.
          await sql(`update "order" set status = 'canceled' where id = ?`, [orderId]);
          await sql(`update payment set captured_at = now() - interval '1 hour' where id = ?`, [
            payment.id,
          ]);
          const byHand = (more: object = {}) =>
            api.post(
              `/admin/unsettled-payments/${payment.id}/refund-sent`,
              { amount: 100, refund_reference: "TYPO2", ...more },
              { headers: owner, validateStatus: () => true },
            );
          // Not in the list, or there with another amount.
          for (const refund_reference of ["TYPO2", listed]) {
            expect((await byHand({ refund_reference })).data).toEqual({
              ok: false,
              warning: "not_listed",
            });
          }
          expect(await saved()).toBe(1);
          expect((await byHand({ unlisted: true })).data).toEqual({ ok: true });
          expect(await saved()).toBe(2);
          // bKash cannot say: no warning, staff looked in the panel.
          bk.state.failNext.set("/refund/payment/status", "drop");
          expect((await byHand({ refund_reference: "TYPO3" })).data).toEqual({ ok: true });
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);
        });

        it("an unknown refund stops recording any refund by hand too, until it is settled", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "drop");
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          await save({ refund_api: "off" });
          const total = Number(payment.amount);
          const asked = bk.requests.length;
          for (const amount of [total, 500]) {
            const res = await refund(payment.id, amount);
            expect(res.status).toBeGreaterThanOrEqual(400);
            expect(res.data.message).toContain(
              "It is not known whether an earlier refund of 500.00 BDT",
            );
            expect(res.data.message).toContain("তাই এখন কিছু পাঠানো বা রেকর্ড করা হয়নি");
          }
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);
          // Staff answer for it, then record the rest.
          expect(
            (
              await answerUnclear(payment.id, {
                sent: true,
                refund_reference: "PANEL9",
                unlisted: true,
              })
            ).status,
          ).toBe(200);
          expect((await refund(payment.id, total - 500)).status).toBe(200);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(2);
          expect(bk.requests).toHaveLength(asked);
        });

        it("the gateway's keys stay while a refund is unknown, and a refund and a key change wait for each other", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const change = jest.fn(async () => "changed");
          const keys = (slug = "bkash") => whileNoRefundIsOpen(slug, change);
          expect(await keys()).toBe("changed");

          // A refund that is being sent: the change waits, and is allowed once it is recorded.
          const real = global.fetch;
          let answer!: () => void;
          let asked!: () => void;
          const answering = new Promise<void>((resolve) => (answer = resolve));
          const asking = new Promise<void>((resolve) => (asked = resolve));
          global.fetch = async (url, init) => {
            if (String(url).endsWith("/refund/payment/transaction")) {
              asked();
              await answering;
            }
            return real(url, init);
          };
          const running = refund(payment.id, 300);
          await asking;
          const waiting = keys();
          await new Promise((r) => setTimeout(r, 1000));
          expect(change).toHaveBeenCalledTimes(1);
          answer();
          expect((await running).status).toBe(200);
          expect(await waiting).toBe("changed");
          global.fetch = real;

          // A change that is being saved: the refund waits for it.
          let saved!: () => void;
          let holding!: () => void;
          const held = new Promise<void>((resolve) => (holding = resolve));
          const slow = whileNoRefundIsOpen("bkash", () => {
            holding();
            return new Promise<void>((resolve) => (saved = resolve));
          });
          await held;
          const sent = bk.requests.length;
          bk.state.failNext.set("/refund/payment/transaction", "drop");
          const late = refund(payment.id, 500);
          await new Promise((r) => setTimeout(r, 1000));
          expect(bk.requests).toHaveLength(sent);
          saved();
          await slow;
          expect((await late).status).toBeGreaterThanOrEqual(400);

          // That one is unknown now (its row is soft-deleted): no change to bKash's keys.
          change.mockClear();
          const { rows } = await (
            container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw: (q: string, b: string[]) => Promise<{ rows: { display_id: number }[] }>;
            }
          ).raw(`select display_id from "order" where id = ?`, [orderId]);
          await expect(keys()).rejects.toThrow(
            `It is not known whether a refund of 500.00 BDT on order #${rows[0]!.display_id} was sent`,
          );
          expect(change).not.toHaveBeenCalled();
          expect(await keys("sslcommerz")).toBe("changed");

          // The same on the connection's card: no key goes, a new one can still be saved.
          await save({ enabled: "off" });
          const quiet = { headers: owner, validateStatus: () => true };
          const removeKey = () => api.delete("/admin/integrations/bkash/secrets/app_secret", quiet);
          const clear = () =>
            api.post("/admin/integrations/bkash", { values: { mode: "live" } }, quiet);
          for (const res of [await removeKey(), await clear()]) {
            expect(res.status).toBe(400);
            expect(res.data.message).toContain("It is not known whether a refund of 500.00 BDT");
            expect(res.data.message).toContain(`অর্ডার #${rows[0]!.display_id}-এর 500.00 টাকার`);
          }
          expect((await save({ app_secret: "another" })).status).toBe(200);
          expect((await answerUnclear(payment.id, { sent: false, note: "Not there" })).status).toBe(
            200,
          );
          expect(await keys()).toBe("changed");
          expect((await removeKey()).status).toBe(200);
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
          expect(after.refunds[0].metadata.gateway.refund_trx_id).toBe("PANEL1");
          expect(await audited(payment)).toEqual(["payment.refund_failed"]);
        });

        it("a double click, or two staff members at once: one refund, one bKash call", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const second = (await staffUser(container, "owner")).headers;
          const by = (headers: object, amount: number) =>
            api.post(
              `/admin/payments/${payment.id}/refund`,
              { amount },
              { headers, validateStatus: () => true },
            );
          for (const amounts of [
            [300, 300],
            [200, 250],
          ]) {
            const before = bk.only().refunds.length;
            const both = await Promise.all([by(owner, amounts[0]!), by(second, amounts[1]!)]);
            expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
            const refused = both.find((r) => r.status === 409)!;
            expect(refused.data.message).toContain("Another refund of this payment was just made");
            expect(refused.data.message).toContain("এইমাত্র করা হয়েছে");
            expect(bk.only().refunds).toHaveLength(before + 1);
          }
          // The same amount again a moment later is the same mistake.
          expect((await by(owner, 300)).status).toBe(409);
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(2);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(2);
        });

        /** Runs SQL against the test's own database. */
        const sql = async (query: string, bindings: unknown[] = []) => {
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            raw: (q: string, b: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
          };
          return (await pg.raw(query, bindings)).rows;
        };
        const ageRefunds = (paymentId: string, seconds: number) =>
          sql(
            `update refund set updated_at = now() - make_interval(secs => ?::int) where payment_id = ?`,
            [seconds, paymentId],
          );
        /** What the refunds took off the order. */
        const offOrder = async (orderId: string) =>
          (
            await sql(
              `select round(amount, 2)::text as amount from order_transaction
                where order_id = ? and reference = 'refund' and deleted_at is null`,
              [orderId],
            )
          ).map((r) => r.amount);
        const sentToBkash = () => bk.sent("/refund/payment/transaction");

        it("a change open on the order: refused before bKash is asked, then refunded once", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          await openEdit(api, owner, orderId);
          for (let i = 0; i < 2; i++) {
            const res = await refund(payment.id, 500);
            expect(res.status).toBe(409);
            expect(res.data.code).toBe("order_change_open");
          }
          expect(sentToBkash()).toHaveLength(0);
          await api.delete(`/admin/order-edits/${orderId}`, { headers: owner });
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect(sentToBkash()).toHaveLength(1);
          expect(await offOrder(orderId)).toEqual(["-500.00"]);
        });

        it("the browser hangs up while bKash works: the same refund again waits and is refused", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const real = global.fetch;
          let answer!: () => void;
          let asked!: () => void;
          const answering = new Promise<void>((resolve) => (answer = resolve));
          const asking = new Promise<void>((resolve) => (asked = resolve));
          // Not a spy: the mock gateway already is one.
          global.fetch = async (url, init) => {
            if (String(url).endsWith("/refund/payment/transaction")) {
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
          await new Promise((r) => setTimeout(r, 300));
          await ageRefunds(payment.id, 70); // no longer the double click of a minute
          const again = refund(payment.id, 500);
          await new Promise((r) => setTimeout(r, 1500));
          answer();
          expect((await again).status).toBe(409);
          global.fetch = real;
          expect(sentToBkash()).toHaveLength(1);
          expect(bk.only().refunds).toHaveLength(1);
          expect(await offOrder(orderId)).toEqual(["-500.00"]);
        });

        it.each([["on"], ["off"]])(
          "sent by bKash, but Medusa could not save it: only staff close it, on the order queue page, once (switch %s by then)",
          async (refund_api) => {
            await switchOn({ refund_api: "on" });
            const { orderId, payment } = await paidOrder();
            const { paymentService_ } = container.resolve(Modules.PAYMENT) as unknown as {
              paymentService_: { update: () => Promise<unknown> };
            };
            const broken = jest
              .spyOn(paymentService_, "update")
              .mockRejectedValueOnce(new Error("database gone"));
            expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
            expect(broken).toHaveBeenCalledTimes(1);
            expect(sentToBkash()).toHaveLength(1);
            expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

            if (refund_api === "off") await save({ refund_api });
            const second = (await staffUser(container, "owner")).headers;
            const seen = bk.only().refunds[0]!.refundTrxId;
            const { data } = await api.get("/admin/unsettled-payments", { headers: second });
            expect(data.unclear_refunds).toMatchObject([
              { payment_id: payment.id, amount: 500, refund_reference: seen },
            ]);
            // Two staff members try the refund again, at once and more than a minute later.
            for (const seconds of [0, 70]) {
              await ageRefunds(payment.id, seconds);
              for (const headers of [owner, second]) {
                for (const amount of [300, 500]) {
                  const res = await api.post(
                    `/admin/payments/${payment.id}/refund`,
                    { amount },
                    { headers, validateStatus: () => true },
                  );
                  expect(res.status).toBe(400);
                  expect(res.data.message).toContain(
                    "already sent an earlier refund of 500.00 BDT",
                  );
                  expect(res.data.message).toContain("সেই রিফান্ড আবার পাঠাবেন না");
                  expect(res.data.message).not.toContain("First refund exactly");
                }
              }
            }
            // bKash said yes: "it was not sent" is no answer.
            const no = await answerUnclear(payment.id, { sent: false, note: "Not there" });
            expect([no.status, no.data.code]).toEqual([409, "already_sent"]);
            // Both record it: once, with bKash's own reference.
            const id = data.unclear_refunds[0].id;
            const both = await Promise.all(
              [owner, second].map((headers) =>
                api.post(
                  `/admin/unsettled-payments/${payment.id}/refunds/${id}/answer`,
                  { sent: true, refund_reference: "typed" },
                  { headers, validateStatus: () => true },
                ),
              ),
            );
            expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
            expect(
              (await api.get("/admin/unsettled-payments", { headers: owner })).data.unclear_refunds,
            ).toEqual([]);
            expect(logged()).not.toContain("REFUND NEEDED BY HAND");
            expect(sentToBkash()).toHaveLength(1);
            const [after] = await orderPayments(container, orderId);
            expect(after.refunds).toHaveLength(1);
            expect(after.refunds[0].metadata.gateway).toMatchObject({
              state: "sent",
              refund_trx_id: bk.only().refunds[0]!.refundTrxId,
            });
            expect(await offOrder(orderId)).toEqual(["-500.00"]);
            // One entry for each of the eight tries above, and one for the answer.
            expect(await audited(payment)).toEqual([
              ...Array(8).fill("payment.refund_blocked"),
              "payment.refund_recorded",
            ]);
          },
        );

        it("sent by bKash, but it is not on the order: refused until staff record it, then on the order once", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const broken = jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValueOnce(new Error("database gone"));
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          broken.mockRestore();
          // At once it is taken for a double click, whatever the amount.
          expect((await refund(payment.id, 300)).data.code).toBe("refund_repeated");
          await ageRefunds(payment.id, 70);
          for (const amount of [300, 500]) {
            expect((await refund(payment.id, amount)).data.message).toContain(
              "could not record it",
            );
          }
          const seen = { sent: true, refund_reference: "RF-1" };
          expect((await answerUnclear(payment.id, seen)).status).toBe(200);
          expect(sentToBkash()).toHaveLength(1);
          expect(await offOrder(orderId)).toEqual(["-500.00"]);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(1);
          // Really a second one, later: sent.
          await ageRefunds(payment.id, 70);
          expect((await refund(payment.id, 500)).status).toBe(200);
          expect(sentToBkash()).toHaveLength(2);
        });

        it.each([
          ["bKash had sent it", true],
          ["bKash never got it", false],
        ])(
          "the server stopped in the middle of a refund (%s): nothing is sent until it is clear what became of it",
          async (_, sent) => {
            await switchOn({ refund_api: "on" });
            const { orderId, payment } = await paidOrder();
            // What a stop leaves behind: Medusa's row, and our note written before bKash is asked.
            await sql(
              `insert into refund (id, payment_id, amount, raw_amount, status, metadata)
               values ('ref_cut', ?, 500, '{"value":"500","precision":20}', 'pending', ?::jsonb)`,
              [payment.id, JSON.stringify({ gateway: { state: "sending", request_id: "RCUT" } })],
            );
            if (sent) {
              bk.only().refunds.push({
                refundTrxId: "RFDCUT",
                refundAmount: "500.00",
                completedTime: "2026-12-24T10:00:00:000",
              });
            }
            // It may still be running.
            await ageRefunds(payment.id, 300);
            for (const amount of [500, 300]) {
              expect((await refund(payment.id, amount)).data.code).toBe("refund_running");
            }
            await ageRefunds(payment.id, 3600);
            const other = await refund(payment.id, 300);
            expect(other.status).toBeGreaterThanOrEqual(400);
            expect(other.data.message).toContain(
              "It is not known whether an earlier refund of 500.00 BDT",
            );
            for (let i = 0; i < 2; i++) {
              const told = await refund(payment.id, 500);
              expect(told.status).toBeGreaterThanOrEqual(400);
              expect(JSON.stringify(told.data)).toContain("Check the merchant panel");
              expect(JSON.stringify(told.data)).toContain("মার্চেন্ট প্যানেল দেখুন");
            }
            // Staff find it in the panel, or send it from there.
            const seen = { sent: true, refund_reference: "RFDCUT" };
            const first = await answerUnclear(payment.id, seen);
            expect(first.status).toBe(200);
            if (!sent) {
              // Not in bKash's list: nothing is saved until staff say it was sent all the same.
              expect(first.data).toEqual({ ok: false, warning: "not_listed" });
              expect(await offOrder(orderId)).toEqual([]);
              const anyway = await answerUnclear(payment.id, { ...seen, unlisted: true });
              expect(anyway.data).toEqual({ ok: true });
            }
            expect(sentToBkash()).toHaveLength(0);
            expect(await offOrder(orderId)).toEqual(["-500.00"]);
          },
        );

        it("recorded by hand, but it is not on the order: the next try finishes it and makes no other", async () => {
          await switchOn();
          const { orderId, payment } = await paidOrder();
          const broken = jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValueOnce(new Error("database gone"));
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          broken.mockRestore();
          expect(await offOrder(orderId)).toEqual([]);
          expect((await refund(payment.id, 500)).data.code).toBe("refund_finished");
          expect((await refund(payment.id, 500)).data.code).toBe("refund_repeated");
          expect(await offOrder(orderId)).toEqual(["-500.00"]);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(1);
          // Staff were told once to send the money.
          expect(logged().split("REFUND NEEDED BY HAND")).toHaveLength(2);
        });

        it("the payment's id written another way in the address is the same payment", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          const encoded = payment.id.replace("_", "%5F");
          const both = await Promise.all([refund(encoded, 300), refund(payment.id, 300)]);
          expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(bk.only().refunds).toHaveLength(1);
          // Encoded twice it is no payment's id: refused before anything is asked or recorded.
          const asked = bk.requests.length;
          expect((await refund(payment.id.replace("_", "%255F"), 200)).status).toBe(404);
          expect(bk.requests).toHaveLength(asked);
        });

        it("only for a refund staff approved: never for core by itself, and not twice per approval", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const payments = container.resolve(Modules.PAYMENT);
          const sent = () => bk.sent("/refund/payment/transaction").length;
          const alone = () => payments.refundPayment({ payment_id: payment.id, amount: 50 });

          // What Medusa's own workflows do: no approval behind it.
          await expect(alone()).rejects.toThrow("need a staff member's approval");
          await expect(
            cancelOrderWorkflow(container).run({ input: { order_id: orderId } }),
          ).rejects.toMatchObject({
            message: expect.stringContaining("the money is not refunded yet"),
          });
          expect(bk.requests.filter((r) => r.path.includes("/refund/"))).toHaveLength(0);
          expect(await audited(payment)).toEqual(["payment.refund_needed"]);
          // The books: the payment still shows the money, nothing is recorded as refunded.
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          // Another workflow started by an approved refund's request does not inherit it, in the
          // request or after it: only the payment and amount approved, once.
          const other = await paidOrder();
          const real = payments.refundPayment.bind(payments);
          let later: Promise<unknown> = Promise.resolve();
          const spy = jest
            .spyOn(payments, "refundPayment")
            .mockImplementation(async (data, ctx) => {
              const outcome = (p: Promise<unknown>) =>
                p.then(
                  () => "sent",
                  () => "refused",
                );
              const wrong = [
                await outcome(real({ payment_id: other.payment.id, amount: 60 })),
                await outcome(real({ payment_id: other.payment.id, amount: 30 })),
              ];
              expect(wrong).toEqual(["refused", "refused"]);
              const done = await real(data, ctx);
              later = new Promise((r) => setTimeout(r, 1_000)).then(() =>
                outcome(real({ payment_id: other.payment.id, amount: 40 })),
              );
              return done;
            });
          expect((await refund(other.payment.id, 40)).status).toBe(200);
          expect(await later).toBe("refused");
          spy.mockRestore();
          expect(sent()).toBe(1);
        });

        it("no amount, or one that is not whole paisa: staff are told so, nothing is sent or recorded", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          const asked = bk.requests.length;
          for (const body of [{ amount: 100.005 }, {}]) {
            const res = await api.post(`/admin/payments/${payment.id}/refund`, body, {
              headers: owner,
              validateStatus: () => true,
            });
            expect(res.status).toBe(400);
            expect(res.data.message).toContain("Enter the exact amount to refund");
          }
          expect(bk.requests).toHaveLength(asked);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);
          expect(await audited(payment)).toEqual([]);
          expect((await refund(payment.id, 100.5)).status).toBe(200);
        });

        it("staff without refunds.create, and API keys, refund nothing", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          const manager = (await staffUser(container, "manager")).headers;
          const key = await container.resolve(Modules.API_KEY).createApiKeys({
            title: "Test",
            type: ApiKeyType.SECRET,
            created_by: "test",
          });
          const basic = "Basic " + Buffer.from(`${key.token}:`).toString("base64");
          for (const headers of [manager, { authorization: basic }]) {
            const res = await api.post(
              `/admin/payments/${payment.id}/refund`,
              { amount: 100 },
              { headers, validateStatus: () => true },
            );
            expect(res.status).toBeGreaterThanOrEqual(400);
          }
          expect(bk.requests.filter((r) => r.path.includes("/refund/"))).toHaveLength(0);
        });

        it("a refused refund is in the audit log", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          // A refund staff asked for and bKash sent is in the log as the request itself (#294).
          expect((await refund(payment.id, 20)).status).toBe(200);
          bk.state.maxRefundable = "100.00";
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          expect(await audited(payment)).toEqual(["payment.refund_failed"]);
        });

        it('bKash does not list the refund at first: it stays unknown, never "not sent"', async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          bk.state.refundsNotListedYet = true;
          const res = await refund(payment.id, 500);
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).toContain("it is not known whether the refund");
          expect(logged()).not.toContain("REFUND NOT SENT");
          expect(JSON.stringify((await refund(payment.id, 300)).data)).toContain(
            "It is not known whether an earlier refund of 500.00 BDT",
          );
          bk.state.refundsNotListedYet = false;
          const reference = bk.only().refunds[0]!.refundTrxId;
          expect(
            (await answerUnclear(payment.id, { sent: true, refund_reference: reference })).status,
          ).toBe(200);
          expect(bk.only().refunds).toHaveLength(1);
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(1);
        });

        it("a refund bKash has not finished stops a second one", async () => {
          await switchOn({ refund_api: "on" });
          const { payment } = await paidOrder();
          bk.only().refunds.push({
            refundTrxId: "OPEN1",
            refundAmount: "500.00",
            completedTime: "",
            status: "Initiated",
          });
          const res = await refund(payment.id, 500);
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).toContain("it is not known whether the refund");
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
        });
      });

      describe("a paid cart whose order cannot be created", () => {
        const failedOrder = async () => {
          const cart = await gatewayCart(api, container);
          await cart.startPayment(PROVIDER);
          const [id, paid] = [...bk.state.payments.entries()].at(-1)!;
          paid.approved = true;
          // The last write of Medusa's cart completion, after the payment is captured.
          const broken = jest
            .spyOn(container.resolve(Modules.ORDER), "addOrderTransactions")
            .mockRejectedValue(new Error("order could not be saved"));
          expect((await cart.complete()).type).toBe("refused");
          expect(broken).toHaveBeenCalled();
          return { id, paid, total: cart.total, ref: paid.invoice };
        };
        const byHand = () => logged().match(/REFUND NEEDED BY HAND/g) ?? [];

        it.each([["on"], ["off"]])(
          "refunds through bKash %s: nothing is sent or recorded as refunded, staff are told once",
          async (refund_api) => {
            await switchOn({ refund_api });
            const { paid, total, ref } = await failedOrder();
            expect(paid.refunds).toHaveLength(0);
            expect(bk.requests.filter((r) => r.path.includes("/refund/"))).toHaveLength(0);
            expect(byHand()).toHaveLength(1);
            expect(logged()).toContain(
              `send ${total} BDT from the merchant panel for reference ${ref}`,
            );
            expect(logged()).not.toContain("session closed without an order");

            const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw: (q: string, b: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
            };
            const audit = await pg.raw(
              `select action, after from audit_entry where entity_id = ? order by chain_seq`,
              [`payses_${ref}`],
            );
            expect(audit.rows).toEqual([
              {
                action: "payment.refund_needed",
                after: {
                  gateway: "bkash",
                  reference: ref,
                  amount: total,
                  cart_id: expect.any(String),
                },
              },
            ]);
            // The books still show the money as taken and not given back.
            const books = await pg.raw(
              `select p.captured_at is not null as captured,
                      (select count(*)::int from refund r
                        where r.payment_id = p.id and r.deleted_at is null) as refunds
                 from payment p where p.payment_session_id = ?`,
              [`payses_${ref}`],
            );
            expect(books.rows).toEqual([{ captured: true, refunds: 0 }]);
          },
        );

        it("the payment itself could not be saved: nothing refunds it, so staff are told", async () => {
          await switchOn({ refund_api: "on" });
          const cart = await gatewayCart(api, container);
          await cart.startPayment(PROVIDER);
          bk.only().payment.approved = true;
          jest
            .spyOn(
              container.resolve(Modules.PAYMENT) as unknown as {
                authorizePaymentSession_: () => Promise<never>;
              },
              "authorizePaymentSession_",
            )
            .mockRejectedValue(new Error("payment could not be saved"));
          expect((await cart.complete()).type).toBe("refused");
          expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
          expect(byHand()).toHaveLength(1);
        });
      });

      describe("cancelling a paid order", () => {
        const cancel = (orderId: string) =>
          api.post(
            `/admin/orders/${orderId}/cancel`,
            {},
            { headers: owner, validateStatus: () => true },
          );
        const sql = (query: string, bindings: string[]) =>
          (
            container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw: (q: string, b: string[]) => Promise<{ rows: Record<string, unknown>[] }>;
            }
          ).raw(query, bindings);
        const statusOf = async (id: string) =>
          (await sql(`select status from "order" where id = ?`, [id])).rows[0]!.status;

        it("sent through bKash: refused until the money is back, then cancelled", async () => {
          await switchOn({ refund_api: "on" });
          const { cart, orderId, payment } = await paidOrder();
          const refused = async () => {
            const asked = bk.requests.length;
            const res = await cancel(orderId);
            expect(res.status).toBe(409);
            expect(res.data.code).toBe("order_has_captured_money");
            expect(res.data.message).toContain("First refund the payment");
            expect(res.data.message).toContain("আগে অর্ডারের পেমেন্টটি রিফান্ড করুন");
            expect(bk.requests).toHaveLength(asked);
            expect(await statusOf(orderId)).toBe("pending");
          };
          await refused();
          // An unknown refund and a partial one are not "the money is back".
          bk.state.failNext.set("/refund/payment/transaction", "lost");
          bk.state.statusDownAfterRefund = true;
          expect((await refund(payment.id, 500)).status).toBeGreaterThanOrEqual(400);
          await refused();
          // Only the staff list closes the unknown one: bKash's panel shows that it was sent.
          expect(
            (
              await answerUnclear(payment.id, {
                sent: true,
                refund_reference: "PANEL5",
                unlisted: true,
              })
            ).status,
          ).toBe(200);
          await refused();
          expect((await refund(payment.id, Number(cart.total) - 500)).status).toBe(200);
          // Nor is one that is still being sent.
          await sql(`update refund set status = 'pending' where payment_id = ?`, [payment.id]);
          await refused();
          await sql(`update refund set status = 'succeeded' where payment_id = ?`, [payment.id]);

          expect((await cancel(orderId)).status).toBe(200);
          expect(await statusOf(orderId)).toBe("canceled");
          expect(bk.only().refunds).toHaveLength(2);
        });

        it("a refund on an order that is already cancelled is refused before bKash is asked", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId, payment } = await paidOrder();
          await sql(`update "order" set status = 'canceled' where id = ?`, [orderId]);
          const asked = bk.requests.length;
          const res = await refund(payment.id, 500);
          expect(res.status).toBe(409);
          expect(res.data.code).toBe("order_canceled");
          expect(res.data.message).toContain("merchant panel");
          expect(res.data.message).toContain("মার্চেন্ট প্যানেল");
          expect(bk.requests).toHaveLength(asked);
          const { rows } = await sql(`select id from refund where payment_id = ?`, [payment.id]);
          expect(rows).toHaveLength(0);
        });

        it("refunded from the merchant panel: refused until staff have recorded it", async () => {
          await switchOn();
          const { cart, orderId, payment } = await paidOrder();
          expect((await cancel(orderId)).status).toBe(409);
          expect(logged()).not.toContain("REFUND NEEDED BY HAND");
          expect((await refund(payment.id, Number(cart.total))).status).toBe(200);
          expect((await cancel(orderId)).status).toBe(200);
          expect(await statusOf(orderId)).toBe("canceled");
          expect(logged().match(/REFUND NEEDED BY HAND/g)).toHaveLength(1);
        });

        const cashOrder = async () => {
          await switchOn({ refund_api: "on" });
          const cart = await gatewayCart(api, container);
          await cart.startPayment(COD_PROVIDER);
          const { order } = await cart.complete();
          const [payment] = await orderPayments(container, order!.id);
          return { orderId: order!.id, payment };
        };
        const post = (path: string, body: object = {}) =>
          api.post(path, body, { headers: owner, validateStatus: () => true });
        /** Runs `then` right after Medusa's cancel has read the order's captures. */
        const whenCancelHasRead = (then: () => Promise<unknown>) => {
          const query = container.resolve(ContainerRegistrationKeys.QUERY);
          const graph = query.graph.bind(query);
          let done = false;
          jest.spyOn(query, "graph").mockImplementation((async (
            ...args: Parameters<typeof graph>
          ) => {
            const result = await graph(...args);
            const fields = (args[0] as { fields?: string[] }).fields;
            if (!done && fields?.includes("payment_collections.payments.captures.raw_amount")) {
              done = true;
              await then();
            }
            return result;
          }) as typeof query.graph);
          return () => done;
        };

        it("cash on delivery with nothing collected: cancelled as before", async () => {
          const { orderId } = await cashOrder();
          expect((await cancel(orderId)).status).toBe(200);
          expect(await statusOf(orderId)).toBe("canceled");
        });

        it("cash that was collected: refused, then recorded as refunded by staff, then cancelled", async () => {
          const { orderId, payment } = await cashOrder();
          expect((await recordAdvance(api, orderId, { headers: owner })).status).toBe(200);
          const refused = await cancel(orderId);
          expect(refused.status).toBe(409);
          expect(refused.data.message).toContain("give it back and record the refund");
          expect(refused.data.message).toContain("রিফান্ডটি রেকর্ড করুন");
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(0);

          const total = Number(payment.amount);
          expect((await refund(payment.id, 100)).status).toBe(200);
          expect((await cancel(orderId)).status).toBe(409);
          expect((await refund(payment.id, total - 100)).status).toBe(200);
          expect((await cancel(orderId)).status).toBe(200);
          expect(await statusOf(orderId)).toBe("canceled");
          expect((await orderPayments(container, orderId))[0].refunds).toHaveLength(2);
          expect(bk.requests).toHaveLength(0);
        });

        it("money that arrives while the cancel is running stops it: nothing is refunded", async () => {
          const { orderId, payment } = await cashOrder();
          const read = whenCancelHasRead(() =>
            container.resolve(Modules.PAYMENT).capturePayment({ payment_id: payment.id }),
          );
          const res = await cancel(orderId);
          expect(read()).toBe(true);
          expect(res.status).toBe(400);
          expect(res.data.message).toContain("the money is not refunded yet");
          expect(await statusOf(orderId)).toBe("pending");
          const [after] = await orderPayments(container, orderId);
          expect(after.captures).toHaveLength(1);
          expect(after.refunds).toHaveLength(0);
        });

        it("money that arrives after the cancel's check stops it too: no refund is even tried", async () => {
          const { orderId, payment } = await cashOrder();
          const payments = container.resolve(Modules.PAYMENT);
          const refunds = jest.spyOn(payments, "refundPayment");
          const step = (
            WorkflowManager.getWorkflow(cancelOrderWorkflowId)!.handlers_ as unknown as Map<
              string,
              { invoke: (args: unknown) => Promise<unknown> }
            >
          ).get("cancel-validate-order")!;
          const checked = step.invoke;
          step.invoke = async (args) => {
            const result = await checked(args);
            await payments.capturePayment({ payment_id: payment.id });
            return result;
          };
          const res = await cancel(orderId).finally(() => (step.invoke = checked));
          expect(res.status).toBe(400);
          expect(res.data.message).toContain("the money is not refunded yet");
          expect(refunds).not.toHaveBeenCalled();
          expect(await statusOf(orderId)).toBe("pending");
          const { rows } = await sql(`select id from refund where payment_id = ?`, [payment.id]);
          expect(rows).toHaveLength(0);
          // Staff find the order open, with its money, and are told what to do first.
          expect((await cancel(orderId)).data.code).toBe("order_has_captured_money");
        });

        it("marking the order as paid waits for a cancel that is running, and finds it cancelled", async () => {
          const { orderId } = await cashOrder();
          const payments = container.resolve(Modules.PAYMENT);
          /** Something more to pay on the order, as after an order edit. */
          const stillToPay = async () => {
            const { id } = await payments.createPaymentCollections({
              currency_code: "bdt",
              amount: 500,
            });
            await container.resolve(ContainerRegistrationKeys.LINK).create({
              [Modules.ORDER]: { order_id: orderId },
              [Modules.PAYMENT]: { payment_collection_id: id },
            });
            return id;
          };
          const markPaid = (id: string) =>
            post(`/admin/payment-collections/${id}/mark-as-paid`, { order_id: orderId });
          const collection = await stillToPay();
          let paid: Promise<{ status: number }> | undefined;
          whenCancelHasRead(async () => {
            paid = markPaid(collection);
            // Long enough for it to finish if nothing made it wait.
            await Promise.race([paid, new Promise((r) => setTimeout(r, 4_000))]);
          });
          expect((await cancel(orderId)).status).toBe(200);
          expect((await paid)!.status).toBeGreaterThanOrEqual(400);
          const after = await payments.retrievePaymentCollection(collection, {
            relations: ["payments"],
          });
          expect(after.payments).toHaveLength(0);

          // The same request with no cancel before it is taken.
          expect((await markPaid(await stillToPay())).status).toBe(200);
        });

        it("a customer's own cancel and the pickup hold job never refund", async () => {
          await switchOn({ refund_api: "on" });
          const { orderId } = await paidOrder();
          await expect(
            customerCancelOrderWorkflow(container).run({
              input: { order_id: orderId, by: "guest", reason: null, outcome: "cancelled" },
            }),
          ).rejects.toMatchObject({ message: expect.stringContaining("paid_online") });
          await expect(
            expirePickupHoldWorkflow(container).run({
              input: {
                order_id: orderId,
                hold_hours: 1,
                cutoff: new Date(Date.now() + 3_600_000).toISOString(),
                placed_at: new Date().toISOString(),
              },
            }),
          ).rejects.toMatchObject({ message: expect.stringContaining("pickup_hold_not_expired") });
          expect(await statusOf(orderId)).toBe("pending");
          expect(bk.requests.filter((r) => r.path.includes("/refund/"))).toHaveLength(0);
        });
      });
    });
  },
});
