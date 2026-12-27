import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bookCaptures, captureCash, LookFirstError } from "../../src/lib/capture-cash";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import bookRecordedCash from "../../src/scripts/book-recorded-cash";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// A repeated press after an error records cash once, and the order's balance is right. Every order
// here is 2 × 5,000 + 80 delivery taka. Test data only.

type Order = {
  summary: { pending_difference: number };
  items: { id: string }[];
  fulfillments: { id: string }[];
  transactions: { amount: number }[] | null;
  payment_collections: {
    id: string;
    payments: {
      id: string;
      captured_at: string | null;
      canceled_at: string | null;
      captures: { id: string; amount: number }[];
    }[];
  }[];
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("cash is recorded once, also after an error", () => {
      let id: string;
      let headers: Record<string, string>;
      const send = (path: string, body: object = {}) =>
        api.post(path, body, { headers, validateStatus: () => true });

      const order = async () =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "order",
              fields: [
                "summary.*",
                "items.id",
                "fulfillments.id",
                "transactions.amount",
                "payment_collections.id",
                "payment_collections.payments.*",
                "payment_collections.payments.captures.id",
                "payment_collections.payments.captures.amount",
              ],
              filters: { id },
            })
        ).data[0] as unknown as Order;
      const paymentsOf = (o: Order) => o.payment_collections.flatMap((c) => c.payments);
      const sum = (rows: { amount: number }[] | null) =>
        (rows ?? []).reduce((n, r) => n + Number(r.amount), 0);
      /** Recorded on the payments, in the order's own balance, and still owed. */
      const money = async () => {
        const o = await order();
        return {
          payments: sum(paymentsOf(o).flatMap((p) => p.captures)),
          balance: sum(o.transactions),
          owed: Number(o.summary.pending_difference),
        };
      };
      const openPayment = async () =>
        paymentsOf(await order()).find((p) => !p.canceled_at && !p.captured_at)!.id;
      const logged = async (action: string) =>
        (
          await getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action })
        ).length;

      /** The order's own booking fails `times` times, after the payment saved the money. */
      const bookingFails = (times: number) => {
        const orders = getContainer().resolve(Modules.ORDER);
        const spy = jest.spyOn(orders, "addOrderTransactions");
        for (let i = 0; i < times; i++) spy.mockRejectedValueOnce(new Error("test failure"));
        return spy;
      };
      const deliver = async () => {
        const items = [{ id: (await order()).items[0]!.id, quantity: 2 }];
        expect((await send(`/admin/orders/${id}/fulfillments`, { items })).status).toBe(200);
        const base = `/admin/orders/${id}/fulfillments/${(await order()).fulfillments[0]!.id}`;
        const labels = [{ tracking_number: "TRACK-001", tracking_url: "", label_url: "" }];
        const additional_data = { courier: "Pathao" };
        const sent = await send(`${base}/shipments`, { items, labels, additional_data });
        expect(sent.status).toBe(200);
        expect((await send(`${base}/mark-as-delivered`)).status).toBe(200);
      };

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        headers = (await staffUser(container, "owner")).headers;
        id = (
          await placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            quantity: 2,
          })
        ).order.id;
      });
      afterEach(() => jest.restoreAllMocks());

      const edit = async () => {
        const { items } = await order();
        const steps: [string, object][] = [
          ["/admin/order-edits", { order_id: id }],
          [`/admin/order-edits/${id}/items/item/${items[0]!.id}`, { quantity: 2 }],
          [`/admin/order-edits/${id}/confirm`, {}],
        ];
        for (const [path, body] of steps) expect((await send(path, body)).status).toBe(200);
      };
      const label = async () => {
        const items = [{ id: (await order()).items[0]!.id, quantity: 2 }];
        if (!(await order()).fulfillments.length) {
          expect((await send(`/admin/orders/${id}/fulfillments`, { items })).status).toBe(200);
        }
        const { data } = await api.get(`/admin/orders/${id}/parcel-cash`, { headers });
        return data.parcels[0].cod_amount;
      };

      it.each([
        [1000, 9080],
        [10080, 0],
      ])("an order change after such an error: %i paid, %i to collect", async (amount, rest) => {
        const failing = bookingFails(50);
        const body = { amount, open: 10080 };
        expect((await send(`/admin/orders/${id}/advance`, body)).status).toBe(200);
        // The balance still cannot be written: nothing is certain, so no payment is opened.
        await edit();
        expect(await label()).toBeNull();
        failing.mockRestore();
        await edit();
        expect(await money()).toEqual({ payments: amount, balance: amount, owed: rest });
        expect(await label()).toBe(rest);
        expect(await logged("payment.balance_corrected")).toBe(1);
      });

      /** Delivered with 10,080 to collect; the customer paid 5,080. 5,000 may still come in later. */
      const paidLess = async () => {
        await deliver();
        const credit = { amount: 5000, reference: "test", reference_id: "test" };
        expect((await send(`/admin/orders/${id}/credit-lines`, credit)).status).toBe(200);
        const less = await send(`/admin/orders/${id}/cash-collected`, {
          amount: 5080,
          open: 10080,
        });
        expect(less.status).toBe(200);
        const { data } = await api.get("/admin/cod-cash", { headers });
        const { payment_id } = data.paid_less[0];
        // As the page showed it: what is missing of the 10,080, and the order's recorded cash.
        return (amount: number, missing: number) =>
          send(`/admin/orders/${id}/late-cash`, {
            payment_id,
            amount,
            missing,
            recorded: 10080 - missing,
          });
      };

      it("money that comes in later, and the look after its failed booking fails too: recorded (#1965)", async () => {
        const late = await paidLess();
        const orders = getContainer().resolve(Modules.ORDER);
        const look = jest.spyOn(orders, "listOrderTransactions");
        const booking = jest.spyOn(orders, "addOrderTransactions").mockImplementationOnce(() => {
          look.mockRejectedValueOnce(new Error("test failure"));
          throw new Error("test failure");
        });
        const looked = new Set<unknown>();
        look.mockClear();
        expect((await late(1000, 5000)).status).toBe(200);
        for (const r of await Promise.allSettled(look.mock.results.map((x) => x.value))) {
          looked.add(r.status);
        }
        expect(looked).toContain("rejected");
        booking.mockRestore();
        look.mockRestore();
        expect(await money()).toEqual({ payments: 6080, balance: 6080, owed: -1000 });
        expect(await logged("payment.late_cash_received")).toBe(1);
        const collection = (await order()).payment_collections.find((c) =>
          c.payments.some((p) => sum(p.captures) === 1000),
        )!;
        const [kept] = await getContainer()
          .resolve(Modules.PAYMENT)
          .listPaymentCollections({ id: collection.id });
        expect(kept!.status).toBe("completed");
        expect((await late(1000, 5000)).status).toBe(409);
        expect((await late(4000, 4000)).status).toBe(200);
      });

      // Once: put right at the same press. Five times: at the next one.
      describe.each([1, 5])("the order's booking fails %i times", (times) => {
        const pressTwice = async (press: () => Promise<{ status: number }>) => {
          const failing = bookingFails(times);
          const first = await press();
          expect(failing).toHaveBeenCalled();
          failing.mockRestore();
          const second = await press();
          return [first.status, second.status];
        };

        it("an advance", async () => {
          const press = () => send(`/admin/orders/${id}/advance`, { amount: 1000, open: 10080 });
          const answers = await pressTwice(press);
          expect(await money()).toEqual({ payments: 1000, balance: 1000, owed: 9080 });
          expect(answers).toEqual([200, 409]);
          expect(await logged("payment.advance_received")).toBe(1);
          // The page loaded again: the next advance is a new one.
          const next = await send(`/admin/orders/${id}/advance`, { amount: 500, open: 9080 });
          expect(next.status).toBe(200);
          expect(await money()).toEqual({ payments: 1500, balance: 1500, owed: 8580 });
        });

        it("the cash of a delivered order, after an advance", async () => {
          const paid = await send(`/admin/orders/${id}/advance`, { amount: 1000, open: 10080 });
          expect(paid.status).toBe(200);
          await deliver();
          const payment = await openPayment();
          const press = () => send(`/admin/payments/${payment}/capture`, { amount: 9080 });
          const failing = bookingFails(times);
          await press();
          failing.mockRestore();
          // Put right after Medusa's answer: nobody has to press again.
          if (times === 1) {
            expect(await money()).toEqual({ payments: 10080, balance: 10080, owed: 0 });
          }
          await press();
          expect(await money()).toEqual({ payments: 10080, balance: 10080, owed: 0 });
        });

        it("Medusa's Mark as paid, after the delivery", async () => {
          await deliver();
          const payments = getContainer().resolve(Modules.PAYMENT);
          const collection = (await order()).payment_collections[0]!.id;
          await payments.cancelPayment(await openPayment());
          await payments.updatePaymentCollections(collection, { status: "not_paid" as never });
          const path = `/admin/payment-collections/${collection}/mark-as-paid`;
          await pressTwice(() => send(path, { order_id: id }));
          expect(await money()).toEqual({ payments: 10080, balance: 10080, owed: 0 });
        });

        it("money that comes in later (#1965)", async () => {
          const late = await paidLess();
          expect(await pressTwice(() => late(1000, 5000))).toEqual([200, 409]);
          expect(await money()).toEqual({ payments: 6080, balance: 6080, owed: -1000 });
          expect(await logged("payment.late_cash_received")).toBe(1);
          expect((await late(4000, 4000)).status).toBe(200);
          expect(await money()).toEqual({ payments: 10080, balance: 10080, owed: -5000 });
        });

        it("the cash of several orders at once", async () => {
          await deliver();
          const orders = [{ order_id: id, amount: 10080 }];
          await pressTwice(() => send("/admin/cod-cash", { orders }));
          expect(await logged("payment.cash_received")).toBe(1);
          expect(await money()).toEqual({ payments: 10080, balance: 10080, owed: 0 });
        });
      });

      /** Saved on the payment only, as an error before this rule left it. */
      const onPaymentOnly = async (amount: number) =>
        getContainer()
          .resolve(Modules.PAYMENT)
          .capturePayment({ payment_id: await openPayment(), amount });
      const SHOP = { user_id: null, role: null };
      const NOTHING = { added: 0, unclear: false };
      const knex = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);

      it("the balance gets the cash that is missing last, never a gateway's money", async () => {
        const container = getContainer();
        await onPaymentOnly(1000);
        const provider = (id: string) => knex()("payment").update({ provider_id: id });
        await provider("pp_bkash_bkash");
        expect(await bookCaptures(container, id, SHOP)).toEqual(NOTHING);
        await provider(COD_PROVIDER);
        expect(await bookCaptures(container, id, SHOP)).toEqual({ ...NOTHING, added: 1000 });
        expect(await bookCaptures(container, id, SHOP)).toEqual(NOTHING);
        expect(await money()).toEqual({ payments: 1000, balance: 1000, owed: 9080 });
      });

      it("an older one stays missing: it may be the same money twice, so people look first", async () => {
        const container = getContainer();
        await onPaymentOnly(1000);
        await onPaymentOnly(1000);
        const twice = paymentsOf(await order())[0]!.captures;
        const { rows } = await knex().raw(
          "select id from capture order by created_at desc limit 1",
        );
        expect(twice.map((c) => c.id)).toContain(rows[0].id);
        await container.resolve(Modules.ORDER).addOrderTransactions([
          {
            order_id: id,
            amount: 1000,
            currency_code: "bdt",
            reference: "capture",
            reference_id: rows[0].id,
          },
        ]);
        const payment = await openPayment();
        const LOOK = { added: 0, unclear: true };
        expect(await bookCaptures(container, id, SHOP)).toEqual(LOOK);
        expect(await money()).toEqual({ payments: 2000, balance: 1000, owed: 9080 });
        await deliver();
        const received = `/admin/orders/${id}/cash-collected`;
        const refused = [
          await send(`/admin/payments/${payment}/capture`, { amount: 8080 }),
          await send(received, { amount: 8080, open: 8080 }),
        ];
        // The total goes down, so staff would choose between two amounts.
        const credit = { amount: 5000, reference: "goodwill", reference_id: "test" };
        expect((await send(`/admin/orders/${id}/credit-lines`, credit)).status).toBe(200);
        refused.push(await send(received, { amount: 8080, open: 8080 }));
        refused.push(await send(received, { amount: 4080, open: 8080 }));
        for (const r of refused) expect([r.status, r.data.code]).toEqual([409, "look_first"]);
        const { data } = await send("/admin/cod-cash", {
          orders: [{ order_id: id, amount: 8080 }],
        });
        expect(data.results).toMatchObject([{ result: "check" }]);
        // Also when a caller did not look before.
        const cash = { payment_id: payment, amount: 8080 };
        await expect(captureCash(container, id, cash, SHOP)).rejects.toThrow(LookFirstError);
        expect(await money()).toEqual({ payments: 2000, balance: 1000, owed: 4080 });
        // A new last one is missing too: not added either.
        await onPaymentOnly(500);
        expect(await bookCaptures(container, id, SHOP)).toEqual(LOOK);
        expect(await money()).toEqual({ payments: 2500, balance: 1000, owed: 4080 });
      });

      it("two missing: perhaps the same money, so nothing is added, recorded or certain", async () => {
        await onPaymentOnly(1000);
        await onPaymentOnly(1000);
        const payment = await openPayment();
        const missing = { payments: 2000, balance: 0, owed: 10080 };
        const answers = [
          await send(`/admin/orders/${id}/advance`, { amount: 500, open: 10080 }),
          await send(`/admin/payments/${payment}/capture`, {}),
        ];
        expect(answers.map((r) => [r.status, r.data.code])).toEqual([
          [409, "look_first"],
          [409, "look_first"],
        ]);
        await edit();
        expect(await label()).toBeNull();
        expect(await money()).toEqual(missing);
      });

      it("two missing, and money comes in later: nothing is recorded (#1965)", async () => {
        const late = await paidLess();
        expect((await late(1000, 5000)).status).toBe(200);
        await knex()("order_transaction").where({ order_id: id }).del();
        const refused = await late(1000, 4000);
        expect([refused.status, refused.data.code]).toEqual([409, "look_first"]);
        expect(await money()).toMatchObject({ payments: 6080, balance: 0 });
        expect(await logged("payment.late_cash_received")).toBe(1);
      });

      it("the runbook: its query lists such an order, and its script puts the balance right once", async () => {
        const container = getContainer();
        const doc = readFileSync(
          join(__dirname, "../../../../docs/runbooks/half-cancelled-orders.md"),
          "utf8",
        );
        const query = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)]
          .map((q) => q[1]!)
          .find((q) => q.includes("recorded_cash"))!;
        const listed = async () => {
          const { rows } = (await knex().raw(query)) as { rows: Record<string, unknown>[] };
          return rows.map((r) => [Number(r.recorded_cash), Number(r.in_balance), r.each_time]);
        };
        const press = () => send(`/admin/orders/${id}/advance`, { amount: 80, open: 10080 });
        expect((await press()).status).toBe(200);
        expect(await listed()).toEqual([]);
        await onPaymentOnly(10000);
        expect(await listed()).toEqual([[10080, 80, "80, 10000 (missing)"]]);

        const { rows } = await knex().raw('select display_id from "order"');
        const run = (...args: string[]) => bookRecordedCash({ container, args });
        await expect(run()).rejects.toThrow("Usage");
        await expect(run("ten")).rejects.toThrow("Usage");
        await run("999999");
        await run(String(rows[0].display_id));
        await run(String(rows[0].display_id));
        expect(await listed()).toEqual([]);
        expect(await money()).toEqual({ payments: 10080, balance: 10080, owed: 0 });
        expect(await logged("payment.balance_corrected")).toBe(1);
      });

      it("nothing was saved: the error stays, and the next press records it", async () => {
        const module = getContainer().resolve(Modules.PAYMENT);
        jest.spyOn(module, "capturePayment").mockRejectedValueOnce(new Error("test failure"));
        const press = () => send(`/admin/orders/${id}/advance`, { amount: 1000, open: 10080 });
        expect((await press()).status).toBe(500);
        expect(await money()).toEqual({ payments: 0, balance: 0, owed: 10080 });
        expect(await logged("payment.advance_received")).toBe(0);
        expect((await press()).status).toBe(200);
        expect(await money()).toEqual({ payments: 1000, balance: 1000, owed: 9080 });
      });
    });
  },
});
