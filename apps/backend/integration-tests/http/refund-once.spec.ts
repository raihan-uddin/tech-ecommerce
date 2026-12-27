import { readFileSync } from "node:fs";
import path from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder, recordAdvance } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// A refund of a cash order is recorded once and completely (issue 2118): pressed twice, or tried
// again after the server stopped halfway. An order here is 2 × 5,000 + 80 taka, paid in cash.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a cash refund is made once", () => {
      let staff: Awaited<ReturnType<typeof staffUser>>;
      let orderId: string;
      let paymentId: string;

      const sql = async <T>(query: string, bindings: unknown[] = []) => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (q: string, b: unknown[]) => Promise<{ rows: T[] }>;
        };
        return (await pg.raw(query, bindings)).rows;
      };
      const refund = (amount: number, headers = staff.headers) =>
        api.post(
          `/admin/payments/${paymentId}/refund`,
          { amount },
          { headers, validateStatus: () => true },
        );
      const ageRefunds = (seconds: number) =>
        sql(
          `update refund set updated_at = now() - make_interval(secs => ?::int) where payment_id = ?`,
          [seconds, paymentId],
        );
      /** The refund everywhere it is written down, and what the customer owes. */
      const books = async () => {
        const amounts = async (query: string, id: string) =>
          (await sql<{ amount: string }>(query, [id])).map((r) => Number(r.amount));
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "order", fields: ["summary.*"], filters: { id: orderId } });
        return {
          refunds: await amounts(
            "select amount from refund where payment_id = ? and deleted_at is null",
            paymentId,
          ),
          transactions: await amounts(
            "select amount from order_transaction where order_id = ? and reference = 'refund' and deleted_at is null",
            orderId,
          ),
          credits: await amounts(
            `select c.amount from order_credit_line c join "order" o on o.id = c.order_id and o.version = c.version
              where c.order_id = ? and c.deleted_at is null`,
            orderId,
          ),
          logged: await amounts(
            "select after ->> 'amount' as amount from audit_entry where action = 'payment.refund' and entity_id = ?",
            paymentId,
          ),
          owed: Number(
            (data[0] as unknown as { summary: { pending_difference: number } }).summary
              .pending_difference,
          ),
        };
      };
      /** What the read-only query of the runbook lists; the text before it starts with `title`. */
      const runbook = async (title: string) => {
        const text = readFileSync(
          path.join(__dirname, "../../../../docs/runbooks/half-cancelled-orders.md"),
          "utf8",
        );
        const query = text.split(title)[1]!.split("```sql\n")[1]!.split("```")[0]!;
        return sql<Record<string, unknown>>(query.trim().replace(/;$/, ""));
      };
      const missing = () => runbook("## 1. A refund the order's accounts do not show");
      const twice = () => runbook("## 5. Refunds that may be recorded twice");
      const once = {
        refunds: [500],
        transactions: [-500],
        credits: [500],
        logged: [500],
        owed: 0,
      };

      beforeEach(async () => {
        await seedRoles(getContainer());
        staff = await staffUser(getContainer(), "owner");
        orderId = (
          await placeOrder(api, getContainer(), {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            quantity: 2,
          })
        ).order.id;
        const paid = await recordAdvance(api, orderId, { headers: staff.headers });
        expect(paid.status).toBe(200);
        paymentId = (
          await sql<{ id: string }>(
            `select p.id from payment p join order_payment_collection opc
               on opc.payment_collection_id = p.payment_collection_id where opc.order_id = ?`,
            [orderId],
          )
        )[0]!.id;
      });
      afterEach(() => jest.restoreAllMocks());

      it("a double press, or two staff members at once: one refund, and the other is told", async () => {
        const other = (await staffUser(getContainer(), "owner")).headers;
        const both = await Promise.all([refund(500), refund(500, other)]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        const refused = both.find((r) => r.status === 409)!;
        expect(refused.data.code).toBe("refund_repeated");
        expect(refused.data.message).toContain("এইমাত্র করা হয়েছে");
        expect(await books()).toEqual(once);
        // Pressed again a moment later: still the same mistake.
        expect((await refund(500)).data.code).toBe("refund_repeated");
        expect(await books()).toEqual(once);
        // Really a second refund of the same amount, a minute later.
        await ageRefunds(70);
        const second = await refund(500);
        expect(second.status).toBe(200);
        expect(second.data.payment.refunds).toHaveLength(2);
        expect(await books()).toEqual({
          refunds: [500, 500],
          transactions: [-500, -500],
          credits: [500, 500],
          logged: [500, 500],
          owed: 0,
        });
        expect(await missing()).toEqual([]);
        expect(await twice()).toEqual([
          expect.objectContaining({ amount: "500", customer_owes: "0" }),
        ]);
      });

      it("a refund an older cancel wrote under the payment's id is on the order already", async () => {
        expect((await refund(500)).status).toBe(200);
        await sql(
          "update order_transaction set reference_id = ? where order_id = ? and reference = 'refund'",
          [paymentId, orderId],
        );
        await ageRefunds(70);
        expect((await refund(300)).status).toBe(200);
        expect((await books()).transactions).toEqual([-500, -300]);
      });

      /** The database itself refuses a new row in `table` until the returned function is called. */
      const refuse = async (table: string) => {
        await sql(`create or replace function refuse_row() returns trigger language plpgsql as
          $$ begin raise exception 'refused by the test'; end $$`);
        await sql(`create trigger refuse_row before insert on "${table}"
          for each row execute function refuse_row()`);
        return () => sql(`drop trigger refuse_row on "${table}"`);
      };

      // What a stop leaves behind: every write from that moment on is missing.
      it.each([
        ["the order's entry", "order_transaction"],
        ["the order change", "order_change"],
        ["the change's action", "order_change_action"],
        ["the credit line", "order_credit_line"],
        ["the log entry", "audit_entry"],
      ])("stopped before %s: the next try finishes that refund", async (_, table) => {
        const allow = await refuse(table);
        expect((await refund(500)).status).toBe(500);
        await allow();
        const left = { refunds: [500], transactions: [], credits: [], logged: [], owed: 0 };
        expect(await books()).toEqual(left);
        expect(await missing()).toEqual([
          expect.objectContaining({ refunds: "1", in_accounts: "0" }),
        ]);

        const again = await refund(500);
        expect(again.status).toBe(409);
        expect(again.data.code).toBe("refund_finished");
        expect(again.data.message).toContain(
          "No new refund was made. An earlier refund of 500.00 BDT",
        );
        expect(again.data.message).toContain("নতুন কোনো রিফান্ড করা হয়নি");
        expect(await books()).toEqual(once);
        expect(await missing()).toEqual([]);
        expect(await twice()).toEqual([]);
        // Not reading the message and pressing once more changes nothing.
        expect((await refund(500)).data.code).toBe("refund_repeated");
        expect(await books()).toEqual(once);
      });

      it("another amount after a stop: the earlier refund is finished first, nothing else", async () => {
        jest
          .spyOn(getContainer().resolve(Modules.ORDER) as never, "addOrderTransactions" as never)
          .mockRejectedValueOnce(new Error("database gone") as never);
        expect((await refund(500)).status).toBeGreaterThanOrEqual(400);
        expect((await refund(300)).data.code).toBe("refund_finished");
        expect(await books()).toEqual(once);
        expect((await refund(300)).status).toBe(200);
        expect((await books()).refunds).toEqual([500, 300]);
        expect((await books()).owed).toBe(0);
      });

      it("the first request hangs: a second press is refused, and once it is over the next one finishes it", async () => {
        const orders = getContainer().resolve(Modules.ORDER);
        let hanging!: () => void;
        const hangs = new Promise<void>((resolve) => (hanging = resolve));
        let stop!: (err: Error) => void;
        const spy = jest
          .spyOn(orders as never, "confirmOrderChange" as never)
          .mockImplementationOnce((() => {
            hanging();
            return new Promise((_, reject) => (stop = reject));
          }) as never);
        const first = refund(500);
        await hangs;
        const second = await refund(500);
        expect(second.status).toBeGreaterThanOrEqual(400);
        expect(second.data.message).toContain("Another refund of this payment is still being sent");
        expect((await books()).refunds).toEqual([500]);
        stop(new Error("server stopped"));
        expect((await first).status).toBeGreaterThanOrEqual(400);
        spy.mockRestore();
        expect((await refund(500)).data.code).toBe("refund_finished");
        expect(await books()).toEqual(once);
      });

      it("cut off before it was saved: it may still run for 10 minutes, then the next try finishes it", async () => {
        await sql(
          `insert into refund (id, payment_id, amount, raw_amount, status)
           values ('ref_cut', ?, 500, '{"value":"500","precision":20}', 'pending')`,
          [paymentId],
        );
        await ageRefunds(300);
        expect((await refund(500)).data.code).toBe("refund_running");
        expect((await refund(300)).data.code).toBe("refund_running");
        await ageRefunds(3600);
        expect((await refund(500)).data.code).toBe("refund_finished");
        expect(await books()).toEqual(once);
        expect((await refund(500)).data.code).toBe("refund_repeated");
        expect(
          await sql("select id, status from refund where payment_id = ?", [paymentId]),
        ).toEqual([{ id: "ref_cut", status: "succeeded" }]);
        // The amount refunded on the order page.
        const [collection] = await sql<{ refunded: string }>(
          `select c.refunded_amount as refunded from payment_collection c
             join payment p on p.payment_collection_id = c.id where p.id = ?`,
          [paymentId],
        );
        expect(Number(collection!.refunded)).toBe(500);
      });

      it.each([
        ["with the gateway's note", '{"gateway":{"state":"not_sent","request_id":"RNO"}}'],
        ["without a note", null],
      ])("a refund that failed (%s) is never put on the order", async (_, metadata) => {
        // Medusa marks it failed and removes the row in a second write: the stop came in between.
        await sql(
          `insert into refund (id, payment_id, amount, raw_amount, status, metadata)
           values ('ref_failed', ?, 500, '{"value":"500","precision":20}', 'failed', ?::jsonb)`,
          [paymentId, metadata],
        );
        // The same amount at once is no repeat: nothing was refunded.
        expect((await refund(500)).status).toBe(200);
        expect(await books()).toEqual(once);
        expect(
          await sql(
            "select status, deleted_at is null as live from refund where id = 'ref_failed'",
          ),
        ).toEqual([{ status: "failed", live: false }]);
      });

      it("stopped, then the order was cancelled: finishing the refund leaves nothing owed", async () => {
        jest
          .spyOn(getContainer().resolve(Modules.ORDER) as never, "addOrderTransactions" as never)
          .mockRejectedValueOnce(new Error("database gone") as never);
        expect((await refund(10_080)).status).toBeGreaterThanOrEqual(400);
        const cancelled = await api.post(
          `/admin/orders/${orderId}/cancel`,
          {},
          { headers: staff.headers, validateStatus: () => true },
        );
        expect(cancelled.status).toBe(200);
        expect((await refund(10_080)).data.code).toBe("refund_finished");
        const after = await books();
        expect(after.owed).toBe(0);
        expect(after.transactions).toEqual([-10_080]);
      });

      it("more than was paid is refused and nothing is written", async () => {
        expect((await refund(20_000)).status).toBe(400);
        expect(await books()).toEqual({
          refunds: [],
          transactions: [],
          credits: [],
          logged: [],
          owed: 0,
        });
      });
    });
  },
});
