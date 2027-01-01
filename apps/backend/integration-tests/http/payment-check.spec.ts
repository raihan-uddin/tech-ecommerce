import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import job, { emailPaymentChecks } from "../../src/jobs/payment-check";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { PAYMENT_UNCLEAR } from "../../src/lib/erase-refusals";
import { checkPayments, resetPausedGateways } from "../../src/lib/payments/check-payments";
import * as paidOrder from "../../src/lib/payments/finish-paid-order";
import { claimDue, pruneChecks, saveCheck } from "../../src/lib/payments/payment-checks";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import {
  EMAIL_BEING_SENT,
  PAID_WITHOUT_ORDER,
  PAYMENT_IN_PROGRESS,
} from "../../src/lib/personal-data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import { loadAllClients } from "../helpers/clients";
import { withConnectionsLeft } from "../helpers/connections";
import { eraseCustomer } from "../helpers/erase";
import { gatewayCart } from "../helpers/gateway-cart";
import { mockNagad, NAGAD_KEYS } from "../helpers/nagad-mock";
import { mockSslcommerz, SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

/* eslint-disable @typescript-eslint/no-explicit-any */
jest.setTimeout(300 * 1000);
// The repair of an order whose payment is open is issue 2119; here only what its answers lead to.
jest.mock("../../src/lib/payments/finish-paid-order", () => ({
  ...jest.requireActual("../../src/lib/payments/finish-paid-order"),
  finishPaidOrder: jest.fn(),
  savePaymentForOrder: jest.fn(),
  announceCountedOrder: jest.fn(),
}));

// The payment check job (issue 521), against the mock gateways on this machine.

const SSL = "pp_sslcommerz_default";
const BKASH = "pp_bkash_default";
const NAGAD = "pp_nagad_default";
const [client] = loadAllClients();
const actual = jest.requireActual<typeof paidOrder>("../../src/lib/payments/finish-paid-order");
const repair = jest.mocked(paidOrder.finishPaidOrder);
const save = jest.mocked(paidOrder.savePaymentForOrder);
const announce = jest.mocked(paidOrder.announceCountedOrder);

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("payments that were started are asked about", () => {
      let container: MedusaContainer;
      let owner: { authorization: string };
      let close: (() => Promise<unknown>)[] = [];

      beforeEach(async () => {
        container = getContainer();
        resetRateLimits();
        resetPausedGateways();
        repair.mockReset().mockResolvedValue("no_order");
        save.mockReset().mockImplementation(actual.savePaymentForOrder);
        announce.mockReset().mockImplementation(actual.announceCountedOrder);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        await seedStore(container, client!);
        await post("/admin/settings/order_alerts", { value: { emails: ["staff@example.test"] } });
      });
      afterEach(async () => {
        for (const fn of close) await fn();
        close = [];
        jest.restoreAllMocks();
      });

      const post = (path: string, body: object = {}, headers: object = owner) =>
        api.post(path, body, { headers, validateStatus: () => true });
      const sql = async (query: string, bindings: unknown[] = []) => {
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (q: string, b: unknown[]) => Promise<{ rows: Record<string, any>[] }>;
        };
        return (await pg.raw(query, bindings)).rows;
      };
      const switchOn = async (slug: string, keys: object, mode = "sandbox") => {
        const res = await post(`/admin/integrations/${slug}`, {
          values: { enabled: "on", mode, ...keys },
        });
        expect([res.status, res.data.message]).toEqual([200, undefined]);
      };
      const started = async (provider: string) => {
        const cart = await gatewayCart(api, container);
        expect((await cart.startPayment(provider)).status).toBe(200);
        const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
        return { ...cart, ref, amount };
      };
      const withSsl = async (mode?: string) => {
        const ssl = await mockSslcommerz();
        close.push(() => ssl.close());
        await switchOn("sslcommerz", SSL_KEYS, mode);
        const cart = await started(SSL);
        const paid = (amount = cart.amount) => ssl.attempt(cart.ref, { status: "VALID", amount });
        return { ...cart, ssl, paid };
      };
      const withBkash = async () => {
        const bk = await mockBkash();
        close.push(() => bk.close());
        resetBkashTokens();
        await switchOn("bkash", BKASH_KEYS);
        const cart = await started(BKASH);
        const executes = () => bk.requests.filter((r) => r.path.endsWith("/execute")).length;
        return { ...cart, bk, executes, payment: bk.only().payment };
      };

      const rowOf = async (ref: string) =>
        (await sql(`select * from payment_check where reference = ?`, [ref]))[0]!;
      const stateOf = async (ref: string) => (await rowOf(ref)).state as string;
      /** Makes the payment this old and due now, for the job and for "ordered since". */
      const age = async (ref: string, hours: number) => {
        await sql(
          `update payment_check set next_check_at = now(),
                  created_at = now() - make_interval(secs => ?::float * 3600)
            where reference = ? and state = 'waiting'`,
          [hours, ref],
        );
      };
      /** One run, with every open payment this many hours old. */
      const run = async (ref: string, hours = 0.1) => {
        await age(ref, hours);
        await checkPayments(container);
        return stateOf(ref);
      };
      const audits = (action: string) =>
        sql(`select entity_id, actor_email, after from audit_entry where action = ?`, [action]);
      const notes = async () =>
        (await api.get("/admin/unsettled-payments", { headers: owner })).data.notes as any[];
      const orders = () => container.resolve(Modules.ORDER).listOrders({});
      /** SSLCOMMERZ's notification, until the shop has dealt with it: Medusa waits some seconds. */
      const notify = async (ssl: any, ref: string) => {
        await api.post("/hooks/payment/sslcommerz_default", ssl.ipn(ref, "VALID"), {
          headers: { "content-type": "application/x-www-form-urlencoded" },
        });
        for (let i = 0; i < 150; i++) {
          const [event] = await sql(`select outcome from webhook_event where reference = ?`, [ref]);
          if (event?.outcome) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        await new Promise((r) => setTimeout(r, 500));
      };
      /** As Medusa does when the shopper gives the payment up: the row is really gone. */
      const removeSession = (ref: string) =>
        sql(`delete from payment_session where id = ?`, [`payses_${ref}`]);
      const settle = async (body: object = {}, headers: object = owner) => {
        const [note] = await notes();
        return withConnectionsLeft<{ status: number; data: any }>(container, 1, () =>
          post(
            `/admin/unsettled-payments/notes/${note.id}/settle`,
            { note: "Looked in the panel", ...body },
            headers,
          ),
        );
      };
      /** Runs `fn` while the database refuses every new row (or change) in `table`. */
      const whileBroken = async (table: string, write: string, fn: () => Promise<unknown>) => {
        await sql(
          `create or replace function test_refuse() returns trigger language plpgsql
             as $$ begin raise exception 'database gone'; end $$`,
        );
        await sql(
          `create trigger test_refuse before ${write} on "${table}" for each row execute function test_refuse()`,
        );
        try {
          return await fn();
        } finally {
          await sql(`drop trigger test_refuse on "${table}"`);
        }
      };

      describe("what is written down", () => {
        it("one row as the payment starts, with the gateway's ids and nothing of the shopper", async () => {
          const { ref, amount, cartId } = await withBkash();
          const row = await rowOf(ref);
          expect(row).toMatchObject({
            gateway: "bkash",
            mode: "sandbox",
            state: "waiting",
            cart_id: cartId,
            asks: 0,
            place_tries: 0,
          });
          expect(Number(row.amount).toFixed(2)).toBe(amount);
          expect(Object.keys(row.gateway_ids).sort()).toEqual(["account", "payment_id"]);
          expect(+new Date(row.next_check_at) - +new Date(row.created_at)).toBeGreaterThan(290_000);
        });

        it("it cannot be written: no page, so nothing can be paid", async () => {
          const ssl = await mockSslcommerz();
          close.push(() => ssl.close());
          await switchOn("sslcommerz", SSL_KEYS);
          const cart = await gatewayCart(api, container);
          const res = (await whileBroken("payment_check", "insert", () =>
            cart.startPayment(SSL),
          )) as { status: number; data: unknown };
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(JSON.stringify(res.data)).not.toContain("gwprocess");
          expect(await sql(`select 1 from payment_check`)).toEqual([]);
        });
      });

      describe("paid, and nobody came back", () => {
        it("the order is placed once, with several workers and the notification", async () => {
          const { ref, paid, ssl } = await withSsl();
          paid();
          await age(ref, 0.1);
          await Promise.all([checkPayments(container), checkPayments(container), notify(ssl, ref)]);
          await run(ref);
          expect(await orders()).toHaveLength(1);
          expect(await stateOf(ref)).toBe("settled");
          expect(await notes()).toEqual([]);
        });

        it("a session that failed at first and was paid after all", async () => {
          const { ref, paid } = await withSsl();
          await sql(`update payment_session set status = 'error' where id = ?`, [`payses_${ref}`]);
          paid();
          expect(await run(ref)).toBe("settled");
          expect(await orders()).toHaveLength(1);
        });

        it("a failed payment is paid while another start is under way: not opened next to it, staff are told", async () => {
          const { ref, ssl, paid, startPayment, session } = await withSsl();
          const old = `payses_${ref}`;
          await sql(`update payment_session set status = 'error' where id = ?`, [old]);
          const payments = container.resolve(Modules.PAYMENT);
          let begun = () => {};
          let go = () => {};
          const started = new Promise<void>((r) => (begun = r));
          const gate = new Promise<void>((r) => (go = r));
          // Medusa deletes the old payment first, then makes the new one.
          const remove = payments.deletePaymentSession.bind(payments);
          jest.spyOn(payments, "deletePaymentSession").mockImplementation(async (...args) => {
            begun();
            await gate;
            return remove(...args);
          });
          // The gateway still said "failed" to this start: it has the cart's turn now.
          ssl.attempt(ref, { status: "FAILED", amount: "1.00" });
          const start = startPayment(SSL);
          await started;
          paid();
          const job = run(ref);
          try {
            await new Promise((r) => setTimeout(r, 1500));
            expect(await sql(`select 1 from payment_session where status = 'pending'`)).toEqual([]);
          } finally {
            go();
          }
          expect((await start).status).toBe(200);
          expect(await job).toBe("waiting");
          expect((await session()).id).not.toBe(old);
          expect(await sql(`select 1 from payment_session where deleted_at is null`)).toHaveLength(
            1,
          );
          expect(await orders()).toEqual([]);
          expect(await run(ref)).toBe("paid_without_order");
          expect(await audits("payment.refund_needed")).toHaveLength(1);
        });

        it("replaced by a new payment while the job waits: that one is not executed, and the shopper finishes it", async () => {
          const { ref, ssl, paid, startPayment, complete } = await withSsl();
          const bk = await mockBkash();
          close.push(() => bk.close());
          resetBkashTokens();
          await switchOn("bkash", BKASH_KEYS);
          await sql(`update payment_session set status = 'error' where id = ?`, [`payses_${ref}`]);
          ssl.attempt(ref, { status: "FAILED", amount: "1.00" });
          const executes = () => bk.requests.filter((r) => r.path.endsWith("/execute")).length;
          const payments = container.resolve(Modules.PAYMENT);
          const remove = payments.deletePaymentSession.bind(payments);
          let job: Promise<string> | undefined;
          // The start has the cart's turn here; the old payment turns out paid, and the job waits.
          jest.spyOn(payments, "deletePaymentSession").mockImplementation(async (...args) => {
            if (!job) {
              paid();
              job = run(ref);
              await new Promise((r) => setTimeout(r, 1500));
            }
            return remove(...args);
          });
          expect((await startPayment(BKASH)).status).toBe(200);
          expect(await job).toBe("waiting");
          expect((await rowOf(ref)).place_tries).toBe(1);
          expect(executes()).toBe(0);
          expect(await orders()).toEqual([]);

          bk.only().payment.approved = true;
          expect((await complete()).type).toBe("order");
          expect(executes()).toBe(1);
          expect(await run(ref)).toBe("paid_without_order");
          expect(await orders()).toHaveLength(1);
        });

        it("bKash is not executed while unpaid; taken with its answer lost, it becomes one order", async () => {
          const { ref, bk, payment, complete, executes } = await withBkash();
          payment.approved = true;
          expect(await run(ref)).toBe("waiting");
          expect(executes()).toBe(0);
          bk.state.failNext.set("/payment/execute", "lost");
          bk.state.failNext.set("/query/payment", "drop");
          expect((await complete()).type).toBe("refused");
          expect(executes()).toBe(1);
          expect(await run(ref)).toBe("settled");
          expect(await orders()).toHaveLength(1);
          expect(executes()).toBe(1);
        });

        it("Nagad: one order; paid after the shopper cancelled, staff are told once", async () => {
          const nagad = await mockNagad();
          close.push(() => nagad.close());
          await switchOn("nagad", NAGAD_KEYS);
          const first = await started(NAGAD);
          nagad.only().order.status = "Success";
          expect(await run(first.ref)).toBe("settled");
          expect(await orders()).toHaveLength(1);
          const second = await started(NAGAD);
          expect(await second.cancel()).toBe("cancelled");
          [...nagad.state.orders.values()].at(-1)!.status = "Success";
          expect(await run(second.ref)).toBe("paid_without_order");
          expect(await orders()).toHaveLength(1);
          expect(await audits("payment.refund_needed")).toHaveLength(1);
        });

        it("completing fails twice: staff are told, and no order is placed after that", async () => {
          const { ref, paid, cartId, complete } = await withSsl();
          paid();
          await sql(`update cart_line_item set variant_id = 'variant_gone' where cart_id = ?`, [
            cartId,
          ]);
          expect(await run(ref)).toBe("waiting");
          expect((await rowOf(ref)).place_tries).toBe(1);
          await run(ref);
          await run(ref);
          expect(await stateOf(ref)).toBe("paid_without_order");
          expect(await orders()).toHaveLength(0);
          expect(await audits("payment.refund_needed")).toHaveLength(1);
          expect((await complete()).type).toBe("refused");
        });
      });

      describe("paid, but no order may be placed", () => {
        it.each([
          ["the session is gone", async (c: any) => void (await removeSession(c.ref)), 0.1],
          ["paid after 24 hours", async () => {}, 25],
          [
            "the cart costs something else now",
            async (c: any) =>
              void (await sql(`update cart_line_item set quantity = 2 where cart_id = ?`, [
                c.cartId,
              ])),
            0.1,
          ],
        ])("%s: staff are told once", async (_what, change, hours) => {
          const cart = await withSsl();
          cart.paid();
          await change(cart);
          expect(await run(cart.ref, hours)).toBe("paid_without_order");
          await run(cart.ref, hours);
          expect(await audits("payment.refund_needed")).toEqual([
            expect.objectContaining({
              entity_id: `payses_${cart.ref}`,
              after: {
                gateway: "sslcommerz",
                reference: cart.ref,
                amount: cart.amount,
                cart_id: cart.cartId,
              },
            }),
          ]);
          expect(await orders()).toHaveLength(0);
        });

        it("another amount than was asked for", async () => {
          const { ref, paid } = await withSsl();
          paid("12.00");
          expect(await run(ref)).toBe("paid_without_order");
          expect(await orders()).toHaveLength(0);
        });

        it.each(["the job", "the notification"])(
          "the shopper ordered with another cart since: %s places no second order",
          async (who) => {
            const { ref, paid, ssl } = await withSsl();
            const other = await gatewayCart(api, container);
            expect((await other.startPayment(COD_PROVIDER)).status).toBe(200);
            const { order } = await other.complete();
            paid();
            if (who === "the notification") await notify(ssl, ref);
            await run(ref);
            expect((await orders()).map((o) => o.id)).toEqual([order!.id]);
            expect(await audits("payment.refund_needed")).toHaveLength(1);
            expect(await stateOf(ref)).toBe("paid_without_order");
            expect((await notes())[0]).toMatchObject({
              kind: "payment_not_saved",
              newer_order: { id: order!.id },
            });
          },
        );

        it("a later order that was cancelled does not count", async () => {
          const { ref, paid } = await withSsl();
          const other = await gatewayCart(api, container);
          await other.startPayment(COD_PROVIDER);
          const { order } = await other.complete();
          await sql(`update "order" set status = 'canceled' where id = ?`, [order!.id]);
          paid();
          expect(await run(ref)).toBe("settled");
          expect(await orders()).toHaveLength(2);
        });

        it("the entry cannot be written: the next run does it, once", async () => {
          const { ref, paid } = await withSsl();
          paid();
          await removeSession(ref);
          await whileBroken("audit_entry", "insert", () => run(ref));
          expect(await stateOf(ref)).toBe("waiting");
          expect(await run(ref)).toBe("paid_without_order");
          expect(await audits("payment.refund_needed")).toHaveLength(1);
        });

        it("staff were told already: not asked again, and the email still goes out", async () => {
          const { ref, amount, ssl } = await withSsl();
          await tellRefundNeeded({ gateway: "sslcommerz", ref, reference: ref, amount });
          const asked = ssl.requests.length;
          expect(await run(ref)).toBe("paid_without_order");
          expect(ssl.requests.length).toBe(asked);
        });
      });

      describe("the cart has an order without this payment", () => {
        const withOrder = async (minutes: number) => {
          const cart = await withSsl();
          const other = await gatewayCart(api, container);
          await other.startPayment(COD_PROVIDER);
          const orderId = (await other.complete()).order!.id;
          await sql(`update order_cart set cart_id = ? where order_id = ?`, [cart.cartId, orderId]);
          await sql(
            `delete from payment where payment_collection_id in
            (select payment_collection_id from order_payment_collection where order_id = ?)`,
            [orderId],
          );
          await sql(
            `update "order" set created_at = now() - make_interval(mins => ?::int) where id = ?`,
            [minutes, orderId],
          );
          cart.paid();
          repair.mockClear(); // the checkout above asks it too
          return { ...cart, orderId };
        };

        describe("count it for this order", () => {
          const staffDecide = async () => {
            const order = await withOrder(30);
            repair.mockResolvedValue("staff");
            expect(await run(order.ref)).toBe("unclear");
            const [note] = await notes();
            expect(note.kind).toBe("payment_for_order");
            return { ...order, sessionId: `payses_${order.ref}`, noteId: note.id as string };
          };
          const count = (noteId: string, headers: object = owner) =>
            post(`/admin/unsettled-payments/notes/${noteId}/count`, {}, headers);
          const lists = async () =>
            (await api.get("/admin/unsettled-payments", { headers: owner })).data;

          it("saved, counted once, the order owes nothing, and the entry is closed", async () => {
            const it = await staffDecide();
            const res = await count(it.noteId);
            expect([res.status, res.data]).toEqual([200, { ok: true }]);
            // Saved a moment ago, when the list of payments does not show it yet.
            expect(
              await sql(`select 1 from payment where captured_at > now() - interval '2 minutes'`),
            ).toHaveLength(1);
            expect(save).toHaveBeenCalledWith(expect.anything(), {
              orderId: it.orderId,
              cartId: it.cartId,
              sessionId: it.sessionId,
              started: {
                provider_id: SSL,
                amount: it.total,
                currency_code: "bdt",
                data: expect.objectContaining({ ref: it.ref, amount: it.total, executed: false }),
              },
            });
            const { data } = await api.get(
              `/admin/orders/${it.orderId}?fields=summary.pending_difference`,
              { headers: owner },
            );
            expect(Number(data.order.summary.pending_difference)).toBe(0);
            expect(announce.mock.calls.map(([, id]) => id)).toEqual([it.orderId]);
            expect(await audits("payment.counted_for_order")).toHaveLength(1);
            expect(await audits("payment.unclear_settled")).toEqual([
              expect.objectContaining({
                entity_id: it.sessionId,
                after: expect.objectContaining({ outcome: "counted", order_id: it.orderId }),
              }),
            ]);
            expect(await lists()).toMatchObject({ payments: [], notes: [] });
            const again = await count(it.noteId);
            expect([again.status, again.data.code]).toEqual([409, "gone"]);
            expect(await audits("payment.counted_for_order")).toHaveLength(1);
          });

          it("the shopper gave the payment up, so its session is gone: counted all the same", async () => {
            const it = await staffDecide();
            await removeSession(it.ref);
            expect((await count(it.noteId)).data).toEqual({ ok: true });
            const { payments, notes: open } = await lists();
            expect([payments, open]).toEqual([[], []]);
            expect(await audits("payment.counted_for_order")).toHaveLength(1);
          });

          it("an order without a customer record is not erased while it is on the list (issue 2059)", async () => {
            const { orderId, cartId } = await staffDecide();
            await sql(`update "order" set customer_id = null, status = 'canceled' where id = ?`, [
              orderId,
            ]);
            await sql(`update cart set customer_id = null where id = ?`, [cartId]);
            const path = `/admin/orders/${orderId}`;
            const erase = async () => {
              for (let i = 0; ; i++) {
                const { data } = await api.get(`${path}/open-points`, { headers: owner });
                const seen = data.open_points.fingerprint;
                const res = await post(`${path}/erase`, {
                  confirm: "ERASE",
                  ...(seen && { open_points_seen: seen }),
                });
                if (res.data.message !== EMAIL_BEING_SENT || i > 100) return res;
                await new Promise((r) => setTimeout(r, 500));
              }
            };
            expect((await erase()).data.message).toBe(PAYMENT_UNCLEAR);
            expect(await sql(`select customer_id from "order" where id = ?`, [orderId])).toEqual([
              { customer_id: null },
            ]);
            await settle({ outcome: "send_back", confirmed: true });
            expect((await notes()).map((n) => n.kind)).toEqual(["payment_to_do"]);
            expect((await erase()).data.message).toBe(PAYMENT_UNCLEAR);
            await settle();
            expect(await notes()).toEqual([]);
            const res = await erase();
            expect([res.status, res.data.message]).toEqual([200, undefined]);
          });

          it("started in another mode than the shop has now: not asked, staff try again", async () => {
            const { noteId, ref } = await staffDecide();
            await sql(`update payment_check set mode = 'live' where reference = ?`, [ref]);
            const res = await count(noteId);
            expect([res.status, res.data.code]).toEqual([409, "save_unclear"]);
            expect(save).not.toHaveBeenCalled();
          });

          it.each(["not_paid", "unclear", "not_for_order", "settled"] as const)(
            "%s: nothing is counted and the entry stays",
            async (refused) => {
              const { noteId } = await staffDecide();
              save.mockResolvedValue({ refused });
              const res = await count(noteId);
              expect([res.status, res.data.code]).toEqual([409, `save_${refused}`]);
              expect(res.data.message).toMatch(/^Not counted: .+ \/ পেমেন্ট হিসেবে ধরা হয়নি: /);
              expect(await audits("payment.counted_for_order")).toHaveLength(0);
              expect(announce).not.toHaveBeenCalled();
              expect((await notes()).map((n) => n.id)).toEqual([noteId]);
            },
          );

          it("a stop after the saving: listed from its own data, and counted there", async () => {
            const it = await staffDecide();
            save.mockImplementationOnce(async (...a) => {
              await actual.savePaymentForOrder(...a);
              throw new Error("the server stopped");
            });
            expect((await count(it.noteId)).status).toBe(500);
            await sql(`update payment set captured_at = now() - interval '5 minutes'`);
            const { payments, notes: open } = await lists();
            expect(open).toEqual([]);
            expect(payments).toEqual([
              expect.objectContaining({ order: expect.objectContaining({ id: it.orderId }) }),
            ]);
            const res = await post(`/admin/unsettled-payments/${payments[0].id}/count`);
            expect(res.data).toEqual({ ok: true });
            expect(announce).toHaveBeenCalledTimes(1);
            expect((await lists()).payments).toEqual([]);
          });

          it("a parcel is on its way with the cash to collect: saved, not counted", async () => {
            const it = await staffDecide();
            const { items } = await container
              .resolve(Modules.ORDER)
              .retrieveOrder(it.orderId, { relations: ["items"] });
            const packed = await post(`/admin/orders/${it.orderId}/fulfillments`, {
              items: items!.map((i) => ({ id: i.id, quantity: 1 })),
            });
            expect(packed.status).toBe(200);
            await sql(`update fulfillment set shipped_at = now()`);
            const res = await count(it.noteId);
            expect([res.status, res.data.code]).toEqual([409, "sent_out"]);
            expect(await audits("payment.counted_for_order")).toHaveLength(0);
            expect(announce).not.toHaveBeenCalled();
          });

          it("the messages cannot be sent: counted all the same", async () => {
            const it = await staffDecide();
            announce.mockRejectedValue(new Error("queue gone"));
            expect((await count(it.noteId)).data).toEqual({ ok: true });
            expect(await audits("payment.counted_for_order")).toHaveLength(1);
          });

          it("needs the right to mark an order paid, and an entry of this kind", async () => {
            const { noteId } = await staffDecide();
            const { headers } = await staffUser(container, "warehouse_stock");
            expect((await count(noteId, headers)).status).toBe(403);
            expect((await count("audent_unknown")).data.code).toBe("gone");
            expect(save).not.toHaveBeenCalled();
          });
        });

        it("younger than ten minutes: it may still be under way, nobody is told", async () => {
          const { ref } = await withOrder(1);
          expect(await run(ref)).toBe("waiting");
          expect(repair).not.toHaveBeenCalled();
          expect(await notes()).toEqual([]);
        });

        it.each([
          ["repaired", 0.1, "settled", 0, 0],
          ["complete", 0.1, "settled", 0, 0],
          ["not_paid", 0.1, "waiting", 0, 0],
          ["unclear", 0.1, "waiting", 0, 0],
          ["unclear", 73, "unclear", 0, 1],
          ["not_for_order", 0.1, "paid_without_order", 1, 0],
          ["staff", 0.1, "unclear", 0, 1],
        ] as const)("%s after %s hours: %s", async (answer, hours, state, refund, unclear) => {
          const { ref, cartId, orderId } = await withOrder(30);
          repair.mockResolvedValue(answer);
          expect(await run(ref, hours)).toBe(state);
          expect(repair).toHaveBeenCalledWith(expect.anything(), {
            cartId,
            sessionId: `payses_${ref}`,
          });
          expect(await audits("payment.refund_needed")).toHaveLength(refund);
          expect(await audits("payment.unclear")).toHaveLength(unclear);
          expect(await orders()).toHaveLength(1);
          if (unclear) {
            const [note] = await notes();
            expect(note).toMatchObject({ kind: "payment_for_order", order: { id: orderId } });
            // The order is there: it cannot be placed by hand as well.
            const res = await settle({ outcome: "by_hand" });
            expect([res.status, res.data.code]).toEqual([409, "no_outcome"]);
          }
        });

        it.each([
          ["staff", "unclear", 0, 1],
          ["not_paid", "unclear", 0, 1],
          ["not_for_order", "paid_without_order", 1, 0],
        ] as const)("another amount arrived, %s: %s", async (answer, state, refund, unclear) => {
          const { ref, ssl } = await withOrder(30);
          ssl.attempt(ref, { status: "VALID", amount: "10.00" });
          repair.mockResolvedValue(answer);
          expect(await run(ref, 0.1)).toBe(state);
          expect(await audits("payment.refund_needed")).toHaveLength(refund);
          expect(await audits("payment.unclear")).toHaveLength(unclear);
        });

        it("linked only through the cart's payment: repaired, and no second order is placed", async () => {
          const { ref, cartId, orderId } = await withOrder(30);
          await sql(`update order_cart set deleted_at = now() where order_id = ?`, [orderId]);
          await sql(
            `update order_payment_collection set payment_collection_id =
               (select payment_collection_id from cart_payment_collection where cart_id = ? limit 1)
              where order_id = ?`,
            [cartId, orderId],
          );
          repair.mockResolvedValue("repaired");
          expect(await run(ref, 0.1)).toBe("settled");
          expect(repair).toHaveBeenCalledTimes(1);
          expect(await orders()).toHaveLength(1);
        });

        it("the repair fails: nobody is told, and it is tried again", async () => {
          const { ref } = await withOrder(30);
          repair.mockRejectedValueOnce(new Error("database gone"));
          expect(await run(ref)).toBe("waiting");
          expect(await notes()).toEqual([]);
          repair.mockResolvedValue("repaired");
          expect(await run(ref)).toBe("settled");
        });
      });

      describe("not paid, or nobody can say", () => {
        it("not paid: asked at the next step, and closed silently after 72 hours", async () => {
          const { ref } = await withSsl();
          expect(await run(ref, 0.1)).toBe("waiting");
          const row = await rowOf(ref);
          expect(row.asks).toBe(1);
          expect(+new Date(row.next_check_at) - +new Date(row.created_at)).toBe(15 * 60_000);
          expect(await run(ref, 73)).toBe("not_paid");
          expect(await notes()).toEqual([]);
        });

        it("a status we do not know is an answer: asked again later, then staff look", async () => {
          const { ref, ssl, amount } = await withSsl();
          ssl.attempt(ref, { status: "SOMETHING_NEW", amount });
          expect(await run(ref, 1)).toBe("waiting");
          expect((await rowOf(ref)).asks).toBe(1);
          expect(await run(ref, 73)).toBe("unclear");
          expect(await audits("payment.unclear")).toHaveLength(1);
          expect((await notes())[0]).toMatchObject({ kind: "payment_unclear", reference: ref });
        });

        it("no answer: the others wait for the next run and no step is used up; then unclear", async () => {
          const { ref, ssl } = await withSsl();
          const second = await started(SSL);
          ssl.state.down = true;
          const asked = ssl.requests.length;
          await age(second.ref, 0.1);
          expect(await run(ref, 1)).toBe("waiting");
          expect(ssl.requests.length).toBe(asked + 1);
          expect([(await rowOf(ref)).asks, (await rowOf(second.ref)).asks]).toEqual([0, 0]);
          const wait = async (r: string) => +new Date((await rowOf(r)).next_check_at) - Date.now();
          expect(await wait(ref)).toBeGreaterThan(8 * 60_000);
          expect(await wait(second.ref)).toBeLessThan(1_000);
          await age(second.ref, 73);
          expect(await run(ref, 73)).toBe("unclear");
          expect(await stateOf(second.ref)).toBe("unclear");
        });

        it("keys removed or refused: not asked for an hour, unclear after 72 hours", async () => {
          const { ref, ssl } = await withSsl();
          const other = "x".repeat(12);
          await switchOn("sslcommerz", { ...SSL_KEYS, store_password: other });
          await run(ref);
          const asked = ssl.requests.length;
          expect(await run(ref)).toBe("waiting");
          expect(ssl.requests.length).toBe(asked);
          expect(await run(ref, 73)).toBe("unclear");
        });

        it("a live payment waits while the shop is in sandbox, and is not asked about", async () => {
          const { ref, ssl } = await withSsl();
          const asked = ssl.requests.length;
          await sql(`update payment_check set mode = 'live' where reference = ?`, [ref]);
          expect(await run(ref)).toBe("waiting");
          expect(ssl.requests.length).toBe(asked);
          expect(await run(ref, 73)).toBe("unclear");
        });

        it("a sandbox payment closes silently once the shop is live", async () => {
          const { ref, ssl } = await withSsl("live");
          const asked = ssl.requests.length;
          await sql(`update payment_check set mode = 'sandbox' where reference = ?`, [ref]);
          expect(await run(ref)).toBe("not_paid");
          expect(ssl.requests.length).toBe(asked);
          expect(await notes()).toEqual([]);
        });

        it("bKash, an execute may have been sent: asked for ten minutes more than a day, then not paid", async () => {
          const { ref, executes } = await withBkash();
          await sql(
            `update payment_session set data = data || '{"execute_sent_at":"2026-01-01T00:00:00Z"}' where id = ?`,
            [`payses_${ref}`],
          );
          expect(await run(ref, 1)).toBe("waiting");
          expect(await run(ref, 24.05)).toBe("waiting");
          expect(await run(ref, 24.2)).toBe("not_paid");
          expect(executes()).toBe(0);
          expect(await notes()).toEqual([]);
        });

        it("bKash does not know the id: with an execute one entry, without it none", async () => {
          const { ref, payment } = await withBkash();
          payment.expired = true;
          expect(await run(ref, 23)).toBe("waiting");
          expect(await run(ref, 72.1)).toBe("not_paid");
          await sql(
            `update payment_check set state = 'waiting', next_check_at = now() where reference = ?`,
            [ref],
          );
          await sql(`update payment_session set data = data || '{"executed":true}' where id = ?`, [
            `payses_${ref}`,
          ]);
          expect(await run(ref, 24.2)).toBe("unclear");
          expect(await audits("payment.unclear")).toHaveLength(1);
        });
      });

      describe("the lease", () => {
        it("a worker that stopped is followed by another; one that is late changes nothing", async () => {
          const { ref, paid } = await withSsl();
          paid();
          await age(ref, 0.1);
          const [held] = await claimDue("sslcommerz", 50);
          expect(held!.reference).toBe(ref);
          expect(await claimDue("sslcommerz", 50)).toEqual([]);
          expect(await run(ref)).toBe("settled");
          expect(await saveCheck(held!, { state: "unclear", next_check_at: null })).toBe(false);
          expect(await stateOf(ref)).toBe("settled");
        });
      });

      describe("erasing the customer while a payment has no answer", () => {
        const eraseOf = async (id: string) => {
          const res = await eraseCustomer(api, id, owner);
          return res.status === 200 ? "erased" : res.data.message;
        };
        const newCustomer = async () =>
          (await container.resolve(Modules.CUSTOMER).createCustomers([{ first_name: "Rahim" }]))[0]!
            .id;
        /** The payment belongs to a customer, and its session is gone from the cart. */
        const ofCustomer = async () => {
          const cart = await withSsl();
          const id = await newCustomer();
          await sql(`update cart set customer_id = ? where id = ?`, [id, cart.cartId]);
          await removeSession(cart.ref);
          return { ...cart, erase: () => eraseOf(id) };
        };
        const unclear = async () => {
          const cart = await ofCustomer();
          cart.ssl.attempt(cart.ref, { status: "SOMETHING_NEW", amount: cart.amount });
          expect(await run(cart.ref, 73)).toBe("unclear");
          return cart;
        };
        const kinds = async () => (await notes()).map((n) => n.kind);

        it("waits for 24 hours; the payment of somebody else does not matter", async () => {
          const { ref, erase } = await ofCustomer();
          expect(await eraseOf(await newCustomer())).toBe("erased");
          expect(await erase()).toBe(PAYMENT_IN_PROGRESS);
          await age(ref, 25);
          expect(await erase()).toBe("erased");
        });

        it("a payment that is saved but not captured still waits; captured, it has its answer", async () => {
          const { ref, cartId, erase } = await ofCustomer();
          await sql(
            `insert into payment (id, amount, raw_amount, currency_code, provider_id, data, payment_collection_id, payment_session_id)
             select 'pay_saved', 100, '{"value":"100"}', 'bdt', ?, '{}', payment_collection_id, ?
               from cart_payment_collection where cart_id = ? limit 1`,
            [SSL, `payses_${ref}`, cartId],
          );
          expect(await erase()).toBe(PAYMENT_IN_PROGRESS);
          await sql(`update payment set captured_at = now(), deleted_at = now()`);
          expect(await erase()).toBe(PAYMENT_IN_PROGRESS);
          await sql(`update payment set deleted_at = null`);
          expect(await erase()).toBe("erased");
        });

        it("unclear, then not paid: erased once it has left the list", async () => {
          const { erase } = await unclear();
          expect(await kinds()).toEqual(["payment_unclear"]);
          expect(await erase()).toBe(PAYMENT_UNCLEAR);
          await settle({ outcome: "not_paid", confirmed: true });
          expect(await kinds()).toEqual([]);
          expect(await erase()).toBe("erased");
        });

        it.each(["send_back", "by_hand"])(
          "unclear, then %s: only after it is done and has left the list",
          async (outcome) => {
            const { erase } = await unclear();
            await settle({ outcome, confirmed: true });
            expect(await kinds()).toEqual(["payment_to_do"]);
            expect(await erase()).toBe(PAYMENT_UNCLEAR);
            expect((await settle()).data).toEqual({ ok: true });
            expect(await kinds()).toEqual([]);
            expect(await erase()).toBe("erased");
          },
        );

        it("closed as not paid, and the money comes after all: until that has left the list", async () => {
          const { ref, ssl, paid, erase } = await unclear();
          await settle({ outcome: "not_paid", confirmed: true });
          paid();
          await notify(ssl, ref);
          expect(await kinds()).toHaveLength(1);
          expect(await erase()).toBe(PAID_WITHOUT_ORDER);
          expect((await settle()).data).toEqual({ ok: true });
          expect(await kinds()).toEqual([]);
          expect(await erase()).toBe("erased");
        });
      });

      describe("staff close an unclear payment", () => {
        const unclear = async () => {
          const cart = await withSsl();
          cart.ssl.attempt(cart.ref, { status: "SOMETHING_NEW", amount: cart.amount });
          expect(await run(cart.ref, 73)).toBe("unclear");
          return cart;
        };
        it("needs the right to refund and an answer", async () => {
          await unclear();
          const staff = (await staffUser(container, "order_manager")).headers;
          expect((await settle({ outcome: "not_paid" }, staff)).status).toBe(403);
          const res = await settle();
          expect([res.status, res.data.code]).toEqual([409, "no_outcome"]);
          expect(await notes()).toHaveLength(1);
        });

        it("not paid: confirmed first, then gone from the cart and the list; told again when money comes", async () => {
          const { ref, ssl, session, complete, paid } = await unclear();
          expect((await settle({ outcome: "not_paid" })).data).toEqual({
            ok: false,
            warning: "no_answer",
          });
          expect(await session()).toBeTruthy();
          const res = await settle({ outcome: "not_paid", confirmed: true });
          expect(res.data).toEqual({ ok: true });
          expect(await session()).toBeUndefined();
          expect(await notes()).toEqual([]);
          expect((await audits("payment.unclear_settled"))[0]).toMatchObject({
            actor_email: expect.any(String),
            after: { outcome: "not_paid", gateway_said: "unknown", note: "Looked in the panel" },
          });
          paid();
          expect((await complete()).type).toBe("refused");
          await notify(ssl, ref);
          expect(await notes()).toEqual([
            expect.objectContaining({
              kind: "payment_not_saved",
              closed: expect.objectContaining({ outcome: "not_paid" }),
            }),
          ]);
          expect(await orders()).toHaveLength(0);
        });

        it.each(["not_paid", "send_back"])(
          "%s, for a payment that had failed: gone from the cart, which can order (issue 2267)",
          async (outcome) => {
            const cart = await withSsl();
            cart.ssl.attempt(cart.ref, { status: "FAILED", amount: cart.amount });
            expect((await cart.complete()).type).toBe("refused");
            expect((await cart.session()).status).toBe("error");
            cart.ssl.attempt(cart.ref, { status: "SOMETHING_NEW", amount: cart.amount });
            expect(await run(cart.ref, 73)).toBe("unclear");
            expect((await cart.session()).status).toBe("error");
            expect((await notes())[0].kind).toBe("payment_unclear");

            expect((await settle({ outcome, confirmed: true })).data).toEqual({ ok: true });
            expect(await cart.session()).toBeUndefined();
            expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
            expect((await cart.complete()).type).toBe("order");
          },
        );

        it("the gateway says paid: not closed as unpaid, and the payment stays on the cart", async () => {
          const { paid, session } = await unclear();
          for (const amount of [undefined, "12.00"]) {
            paid(amount);
            const res = await settle({ outcome: "not_paid", confirmed: true });
            expect([res.status, res.data.code]).toEqual([409, "is_paid"]);
          }
          expect(await session()).toBeTruthy();
          expect(await notes()).toHaveLength(1);
        });

        it.each(["send_back", "by_hand"])(
          "%s: still to do until it is done, and no second entry when the money is reported",
          async (outcome) => {
            const { ref, paid, ssl, complete } = await unclear();
            paid();
            expect((await settle({ outcome })).data).toEqual({ ok: true });
            expect(await notes()).toEqual([
              expect.objectContaining({
                kind: "payment_to_do",
                closed: expect.objectContaining({ outcome, note: "Looked in the panel" }),
              }),
            ]);
            expect((await complete()).type).toBe("refused");
            await notify(ssl, ref);
            expect(await notes()).toHaveLength(1);
            expect(await audits("payment.unclear_paid")).toHaveLength(0);
            expect(await orders()).toHaveLength(0);
            // Kept while there is work left.
            await sql(`update payment_check set updated_at = now() - interval '91 days',
              emailed_at = now()`);
            const before = new Date(Date.now() - 90 * 86_400_000);
            expect(await pruneChecks(before)).toBe(0);
            expect((await settle()).data).toEqual({ ok: true });
            expect(await notes()).toEqual([]);
            expect(await pruneChecks(before)).toBe(1);
          },
        );

        it("by hand, although the gateway says that it was not paid: confirmed first", async () => {
          const { ref, ssl, paid } = await unclear();
          ssl.attempt(ref);
          expect((await settle({ outcome: "by_hand" })).data.warning).toBe("says_not_paid");
          expect((await settle({ outcome: "by_hand", confirmed: true })).data.ok).toBe(true);
          // Paid after all: written down, and nothing new for staff to send back.
          paid();
          await notify(ssl, ref);
          expect(await audits("payment.unclear_paid")).toHaveLength(1);
          expect(await audits("payment.refund_needed")).toHaveLength(0);
          expect((await notes()).map((n) => n.kind)).toEqual(["payment_to_do"]);
        });

        it("the money arrives while the payment is taken off the cart: not closed as unpaid", async () => {
          const { ssl, paid, amount } = await unclear();
          paid();
          jest
            .spyOn(ssl.state.attempts, "get")
            .mockReturnValueOnce([{ status: "SOMETHING_NEW", amount }]);
          const res = await settle({ outcome: "not_paid", confirmed: true });
          expect([res.status, res.data.code]).toEqual([409, "is_paid"]);
          expect(await audits("payment.unclear_settled")).toHaveLength(0);
          expect((await notes()).map((n) => n.kind)).toEqual(["payment_not_saved"]);
        });

        it("the payment cannot be taken off the cart: nothing is saved, the second try works", async () => {
          await unclear();
          const res = (await whileBroken("payment_session", "delete", () =>
            settle({ outcome: "send_back" }),
          )) as { status: number; data: { code: string } };
          expect([res.status, res.data.code]).toEqual([409, "not_freed"]);
          expect((await notes())[0].kind).toBe("payment_unclear");
          expect((await settle({ outcome: "send_back" })).data).toEqual({ ok: true });
        });

        it("the shopper comes back, paid: the entry shows the order, and closing it changes nothing", async () => {
          const { paid, complete } = await unclear();
          paid();
          const { order } = await complete();
          expect((await notes())[0]).toMatchObject({
            kind: "payment_became_order",
            order: { id: order!.id },
          });
          await sql(`update "order" set status = 'canceled' where id = ?`, [order!.id]);
          expect((await notes())[0].kind).toBe("payment_order_cancelled");
          await sql(`update "order" set status = 'pending' where id = ?`, [order!.id]);
          expect((await settle()).data).toEqual({ ok: true });
          expect(await notes()).toEqual([]);
          expect(await orders()).toHaveLength(1);
        });

        it("the session is gone: the gateway is asked with what was written down", async () => {
          const { ref, paid } = await unclear();
          await removeSession(ref);
          paid();
          const res = await settle({ outcome: "not_paid", confirmed: true });
          expect(res.data.code).toBe("is_paid");
          expect((await settle({ outcome: "send_back" })).data).toEqual({ ok: true });
        });
      });

      describe("the email", () => {
        const emails = () =>
          container
            .resolve(Modules.NOTIFICATION)
            .listNotifications({ template: "staff-payment-checks" } as never);

        it("one per run, once per payment, with ids only", async () => {
          const { ref, paid } = await withSsl();
          paid();
          await removeSession(ref);
          await age(ref, 0.1);
          await job(container);
          await job(container);
          const rows = await emails();
          expect(rows).toHaveLength(1);
          expect(rows[0]).toMatchObject({
            to: "staff@example.test",
            data: { check_ids: [(await rowOf(ref)).id] },
          });
          expect((await rowOf(ref)).emailed_at).toBeTruthy();
        });

        it("a stop before the mark sends no second one", async () => {
          const { ref, paid } = await withSsl();
          paid();
          await removeSession(ref);
          await run(ref);
          await emailPaymentChecks(container);
          await sql(`update payment_check set emailed_at = null`);
          await emailPaymentChecks(container);
          expect(await emails()).toHaveLength(1);
        });
      });
    });
  },
});
