import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { whileNoRefundIsOpen } from "../../src/lib/payments/gateway-refunds";
import { withPayment } from "../../src/lib/payments/unsettled-payments";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { runThemePublish, withThemeLock } from "../../src/workflows/settings/theme-history";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import { dbOf, withConnectionsLeft } from "../helpers/connections";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// Refunds, settlements and other work that keeps a database connection leave some for the rest.
// Against the mock bKash on this machine only. A request that gets no connection fails after LIMIT.
const LIMIT = 10_000;
const PROVIDER = "pp_bkash_default";
const SEND = "/refund/payment/transaction";

type Answer = { status: number };
type Payment = { id: string; payment_session_id: string; data: { payment_id: string } };

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("many refunds at once", () => {
      let container: MedusaContainer;
      let bk: Awaited<ReturnType<typeof mockBkash>>;
      let staff: Awaited<ReturnType<typeof staffUser>>[];
      let shop: Awaited<ReturnType<typeof gatewayCart>>;
      let pool: ReturnType<typeof dbOf>["pool"];
      let usual: number;
      /** How many refund calls wait at the gateway now, and the most there ever were. */
      let atGateway: number;
      let most: number;
      /** What the gateway waits for before it answers a refund call. */
      let answering: () => Promise<unknown>;

      /** Work that waits for `gate` ends with `open`, or with the test: a failed one holds nothing. */
      const opened: (() => void)[] = [];
      const hold = () => {
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        opened.push(open);
        return { gate, open };
      };

      const sql = async <T>(query: string, bindings: unknown[] = []) => {
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (q: string, b: unknown[]) => Promise<{ rows: T[] }>;
        };
        return (await pg.raw(query, bindings)).rows;
      };
      const until = async (true_: () => boolean) => {
        for (let i = 0; i < 400 && !true_(); i++) await new Promise((r) => setTimeout(r, 25));
        expect(true_()).toBe(true);
      };
      const paid = async (count: number) => {
        const payments: Payment[] = [];
        for (let i = 0; i < count; i++) {
          shop = await gatewayCart(api, container);
          await shop.startPayment(PROVIDER);
          [...bk.state.payments.values()].at(-1)!.approved = true;
          const { order } = await shop.complete();
          payments.push((await orderPayments(container, order!.id))[0]);
        }
        return payments;
      };
      const refund = (payment: Payment, by = 0, more: object = {}) =>
        api.post(
          `/admin/payments/${payment.id}/refund`,
          { amount: 500 },
          { headers: staff[by]!.headers, validateStatus: () => true, ...more },
        );
      const sentFor = (p: Payment) => bk.state.payments.get(p.data.payment_id)!.refunds.length;
      /** Every trace of a refund of this payment: rows (failed ones too), order books, audit. */
      const traces = async (p: Payment) =>
        (
          await sql<{ rows: number; books: number; audit: number }>(
            `select (select count(*)::int from refund where payment_id = ?) as rows,
                    (select count(*)::int from order_transaction t join refund r on r.id = t.reference_id
                      where r.payment_id = ?) as books,
                    (select count(*)::int from audit_entry
                      where entity_id in (?, ?) and action like 'payment.refund%') as audit`,
            [p.id, p.id, p.id, p.payment_session_id],
          )
        )[0];
      const none = { rows: 0, books: 0, audit: 0 };
      const once = { rows: 1, books: 1, audit: 1 };

      beforeEach(async () => {
        container = getContainer();
        bk = await mockBkash();
        const gateway = global.fetch;
        atGateway = most = 0;
        answering = async () => undefined;
        global.fetch = async (url, init) => {
          if (!String(url).endsWith(SEND)) return gateway(url, init);
          most = Math.max(most, ++atGateway);
          try {
            await answering();
            return await gateway(url, init);
          } finally {
            atGateway--;
          }
        };
        resetBkashTokens();
        resetRateLimits();
        await seedRoles(container);
        staff = [await staffUser(container, "owner"), await staffUser(container, "owner")];
        shop = await gatewayCart(api, container);
        await api.post(
          "/admin/integrations/bkash",
          { values: { enabled: "on", mode: "sandbox", ...BKASH_KEYS, refund_api: "on" } },
          { headers: staff[0]!.headers },
        );
        ({ pool } = dbOf(container));
        expect(pool.max).toBe(10);
        usual = pool.acquireTimeoutMillis;
      });
      afterEach(async () => {
        opened.splice(0).forEach((open) => open());
        await until(() => atGateway === 0 && pool.numPendingAcquires() === 0);
        pool.acquireTimeoutMillis = usual;
        await bk.close();
        jest.restoreAllMocks();
      });

      it("20 at once: each is sent and recorded once, by who asked for it, and the shop goes on", async () => {
        const payments = await paid(20);
        pool.acquireTimeoutMillis = LIMIT;
        answering = () => new Promise((r) => setTimeout(r, 300));
        let over = false;
        const all = Promise.all(payments.map((p, i) => refund(p, i % 2))).finally(
          () => (over = true),
        );
        let slowest = 0;
        while (!over) {
          const from = Date.now();
          const cart = await api.get(`/store/carts/${shop.cartId}`, {
            headers: shop.headers,
            validateStatus: () => true,
          });
          expect(cart.status).toBe(200);
          slowest = Math.max(slowest, Date.now() - from);
          await new Promise((r) => setTimeout(r, 50));
        }
        expect((await all).map((r) => r.status)).toEqual(payments.map(() => 200));
        expect(most).toBe(3);
        expect(slowest).toBeLessThan(LIMIT);
        for (const [i, p] of payments.entries()) {
          expect(sentFor(p)).toBe(1);
          expect(await traces(p)).toEqual(once);
          const [row] = await sql<{ created_by: string }>(
            `select created_by from refund where payment_id = ?`,
            [p.id],
          );
          expect(row!.created_by).toBe(staff[i % 2]!.user.id);
        }
      });

      it("who waits too long is refused with nothing done; a browser that hangs up meanwhile still gets its one refund", async () => {
        const payments = await paid(6);
        const [late, gone] = payments.slice(3) as [Payment, Payment];
        pool.acquireTimeoutMillis = LIMIT;
        const { gate, open: answer } = hold();
        answering = () => gate;
        const sending = payments.slice(0, 3).map((p) => refund(p));
        await until(() => atGateway === 3);

        const from = Date.now();
        const refused = await refund(late);
        expect(Date.now() - from).toBeGreaterThan(19_000);
        expect(Date.now() - from).toBeLessThan(23_000);
        expect(refused.status).toBe(400);
        expect(refused.data.type).toBe("not_allowed");
        expect(refused.data.message).toContain("Nothing was refunded now");
        expect(refused.data.message).toContain("এখন কোনো রিফান্ড হয়নি");
        expect(refused.data.message).toContain("it can send the money a second time");
        expect(refused.data.message).toContain("টাকা দ্বিতীয়বার চলে যেতে পারে");
        expect(await traces(late)).toEqual(none);

        const browser = new AbortController();
        const hungUp = refund(gone, 0, { signal: browser.signal }).catch(() => "hung up");
        await new Promise((r) => setTimeout(r, 300));
        browser.abort();
        expect(await hungUp).toBe("hung up");
        expect(await traces(gone)).toEqual(none);
        // Pressed again while the first one still waits: one refund, not two.
        const again = refund(gone);
        await new Promise((r) => setTimeout(r, 300));
        answer();
        expect((await Promise.all(sending)).map((r) => r.status)).toEqual([200, 200, 200]);
        expect((await again).data.code).toBe("refund_repeated");
        expect([sentFor(gone), sentFor(late)]).toEqual([1, 0]);
        expect(await traces(gone)).toEqual(once);

        // The refused one was not kept for later, and can be made now.
        expect(await traces(late)).toEqual(none);
        expect((await refund(late)).status).toBe(200);
        expect(sentFor(late)).toBe(1);
        expect(await traces(late)).toEqual(once);
      });

      it("three presses on one slow payment take one place: other payments go through, each sent once", async () => {
        const [slow, ...others] = (await paid(3)) as [Payment, Payment, Payment];
        const { gate, open: answer } = hold();
        answering = () => {
          answering = async () => undefined; // only the first one is slow
          return gate;
        };
        const first = refund(slow);
        await until(() => atGateway === 1);
        const more = [refund(slow, 1), refund(slow)];
        await new Promise((r) => setTimeout(r, 500));

        const from = Date.now();
        const through = await Promise.all(others.map((p) => refund(p)));
        expect(through.map((r) => r.status)).toEqual([200, 200]);
        expect(Date.now() - from).toBeLessThan(10_000);
        expect(atGateway).toBe(1);

        answer();
        expect((await first).status).toBe(200);
        expect((await Promise.all(more)).map((r) => r.data.code)).toEqual(
          Array(2).fill("refund_repeated"),
        );
        for (const p of [slow, ...others]) {
          expect(sentFor(p)).toBe(1);
          expect(await traces(p)).toEqual(once);
        }
      });

      it("three settlements of one slow payment take one place, and who waits too long for any lock is told so", async () => {
        const [slow, other, cart, lock] = (await paid(4)) as [Payment, Payment, Payment, Payment];
        const options = { now: true, settled: true };
        const { gate, open: end } = hold();
        const settle = jest.fn(() => gate.then(() => "settled"));
        const late = jest.fn(async () => "done");
        const said = (p: Payment, work: () => Promise<string>) =>
          withPayment(p.id, work, options).catch((e: Error) => e.message);
        const first = said(slow, settle);
        await until(() => settle.mock.calls.length === 1);
        const from = Date.now();
        const more = [said(slow, late), said(slow, late)];
        await new Promise((r) => setTimeout(r, 500));
        expect(await said(other, async () => "other")).toBe("other");
        expect(Date.now() - from).toBeLessThan(5000);

        // Somebody else holds the cart's own lock, or the payment's.
        const [row] = await sql<{ cart_id: string }>(
          `select cart_id from cart_payment_collection c join payment p
             on p.payment_collection_id = c.payment_collection_id where p.id = ?`,
          [cart.id],
        );
        const held = container.resolve(Modules.LOCKING).execute(row!.cart_id, () => gate);
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          transaction: (
            fn: (trx: { raw: (q: string, b: unknown[]) => Promise<unknown> }) => Promise<void>,
          ) => Promise<void>;
        };
        let locked = false;
        const holding = pg.transaction(async (trx) => {
          await trx.raw(
            `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
            [lock.id],
          );
          locked = true;
          await gate;
        });
        await until(() => locked);
        const told = await Promise.all([...more, said(cart, late), said(lock, late)]);
        for (const text of told) expect(text).toContain("Other payments are being saved right now");
        expect(Date.now() - from).toBeLessThan(25_000);
        expect(late).not.toHaveBeenCalled();

        end();
        expect(await first).toBe("settled");
        await Promise.all([held, holding]);
        // An error of the work itself is not taken for a lock that was not free.
        const own = async () => Promise.reject(new Error("Timed-out acquiring lock."));
        expect(await said(slow, own)).toBe("Timed-out acquiring lock.");
        for (const p of [slow, cart, lock]) expect(await said(p, late)).toBe("done");
      });

      it("all of them at their most: one connection is left, a customer's paid order is placed, and all end", async () => {
        const payments = await paid(10);
        shop = await gatewayCart(api, container);
        await shop.startPayment(PROVIDER);
        [...bk.state.payments.values()].at(-1)!.approved = true;
        pool.acquireTimeoutMillis = LIMIT;
        const { gate, open: answer } = hold();
        answering = () => gate;
        const refunds = payments.slice(0, 5).map((p) => refund(p));
        await until(() => atGateway === 3);
        const settle = jest.fn(() => gate.then(() => "settled"));
        const settling = payments
          .slice(5)
          .map((p) => withPayment(p.id, settle, { now: true, settled: true }));
        await until(() => settle.mock.calls.length === 3);
        const change = jest.fn(async () => "changed");
        const keys = [1, 2, 3, 4].map(() => whileNoRefundIsOpen("bkash", change));
        const theme = withThemeLock(container, () => gate);
        // In place of a payment that is saved for an order (one at a time, paid-order-repair.spec).
        const saving = await dbOf(container).acquireConnection();
        opened.push(() => void dbOf(container).releaseConnection(saving));
        await until(() => pool.numUsed() === 9);

        expect((await shop.complete()).type).toBe("order");
        await until(() => pool.numUsed() === 9);
        expect([atGateway, settle.mock.calls.length, change.mock.calls.length]).toEqual([3, 3, 0]);

        answer();
        expect((await Promise.all(refunds)).map((r) => r.status)).toEqual(Array(5).fill(200));
        expect(await Promise.all(settling)).toEqual(Array(5).fill("settled"));
        expect(await Promise.all(keys)).toEqual(Array(4).fill("changed"));
        await theme;
        expect(payments.map(sentFor)).toEqual([...Array(5).fill(1), ...Array(5).fill(0)]);
      });

      it("a settlement, or a refund while keys are changed, that waits too long is refused with nothing done", async () => {
        const payments = await paid(5);
        const { gate, open: end } = hold();
        const options = { now: true, settled: true };
        const settle = jest.fn(() => gate);
        const running: Promise<unknown>[] = payments
          .slice(0, 3)
          .map((p) => withPayment(p.id, settle, options));
        await until(() => settle.mock.calls.length === 3);
        const changing = jest.fn(() => gate);
        running.push(whileNoRefundIsOpen("bkash", changing));
        await until(() => changing.mock.calls.length === 1);

        const late = jest.fn(async () => "done");
        const other = payments[4]!;
        const [settled, refused] = await Promise.all([
          withPayment(payments[3]!.id, late, options).catch((e: Error) => e.message),
          refund(other),
        ]);
        expect(settled).toContain("Nothing was saved and no money was sent now");
        expect(refused.status).toBe(400);
        expect(refused.data.message).toContain(
          "The keys of this payment gateway are being changed",
        );
        expect(sentFor(other)).toBe(0);
        end();
        await Promise.all(running);
        expect(late).not.toHaveBeenCalled();
        expect(sentFor(other)).toBe(0);
        expect(await withPayment(payments[3]!.id, late, options)).toBe("done");
        expect((await refund(other)).status).toBe(200);
        expect(sentFor(other)).toBe(1);
      });

      it("each of them works with the connection it keeps and one more, or with one alone", async () => {
        const [first, second] = (await paid(2)) as [Payment, Payment];
        const headers = { headers: staff[0]!.headers, validateStatus: () => true };
        const refunded: Answer = await withConnectionsLeft(container, 2, () => refund(first));
        expect(refunded.status).toBe(200);
        expect(await traces(first)).toEqual(once);

        const byHand = await withConnectionsLeft(container, 2, () =>
          withPayment(second.id, async (row) => row.id, { now: true, settled: true }),
        );
        expect(byHand).toBe(second.id);
        const change = async () => (await sql<{ one: number }>("select 1 as one"))[0]!.one;
        expect(
          await withConnectionsLeft(container, 2, () => whileNoRefundIsOpen("bkash", change)),
        ).toBe(1);
        const actor = { user_id: staff[0]!.user.id, role: "owner" };
        const published = await withConnectionsLeft(container, 2, () =>
          runThemePublish(container, {
            value: { palette: "test" } as never,
            note: "",
            actor,
            actorEmail: null,
            action: "settings.theme.publish",
            rollbackOf: null,
            clearDraftIfUpdatedAt: null,
          }),
        );
        expect(published.version).toBeGreaterThan(0);

        const needed = { gateway: "bkash", ref: "lost1", reference: "lost1", amount: "70.00" };
        expect(
          await withConnectionsLeft(container, 1, () => tellRefundNeeded(needed as never)),
        ).toBe(true);
        expect(await tellRefundNeeded(needed as never)).toBe(true);
        const list = async () =>
          (await api.get("/admin/unsettled-payments", headers)).data.notes as { id: string }[];
        const notes = await list();
        expect(notes).toHaveLength(1);
        const closed: Answer = await withConnectionsLeft(container, 1, () =>
          api.post(
            `/admin/unsettled-payments/notes/${notes[0]!.id}/settle`,
            { note: "Sent" },
            headers,
          ),
        );
        expect(closed.status).toBe(200);
        expect(await list()).toEqual([]);
        const entries = await sql<{ action: string; actor_email: string | null }>(
          `select action, actor_email from audit_entry where entity_id = 'payses_lost1' order by chain_seq`,
        );
        expect(entries).toEqual([
          { action: "payment.refund_needed", actor_email: null },
          { action: "payment.refund_needed_settled", actor_email: staff[0]!.user.email },
        ]);
      });
    });
  },
});
