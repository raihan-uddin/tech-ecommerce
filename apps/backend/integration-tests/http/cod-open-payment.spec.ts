import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { cancelBlock, CANCEL_FIELDS, type CancelRow } from "../../src/lib/order-cancel";
import { buildInvoices } from "../../src/lib/invoice/data";
import { withOrderMetadataLock } from "../../src/lib/order-metadata";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";
import { cashOrderShop, type Money, type CashOrderShop } from "../helpers/cod-open-payment";

jest.setTimeout(300 * 1000);

// One correct open cash payment after an order edit, a return or a credit line (issue 1845).
// Edits, returns and credit lines, and recording the cash after them.
// The orders and their money: helpers/cod-open-payment.ts.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the open payment of a cash order", () => {
      const shop = cashOrderShop({ api, getContainer });
      const {
        opts,
        send,
        post,
        graph,
        newOrder,
        itemOf,
        payments,
        money,
        openPayment,
        advance,
        capture,
        beginEdit,
        edit,
        pack,
        beginReturn,
        receive,
        parcelCash,
        audits,
        collected,
        cashRows,
        bringBack,
        credit,
        received,
        paidLess,
        lessRow,
        later,
        next,
        refusedAs,
      } = shop;
      let owner: ReturnType<CashOrderShop["now"]>["owner"];
      beforeEach(() => {
        ({ owner } = shop.now());
      });

      it("edits before the parcel leaves: one payment for the new total, label and list show it", async () => {
        const id = await newOrder(2);
        await pack(id, 1);
        for (const [quantity, total] of [
          [3, 15080],
          [2, 10080],
          [2, 10080], // no change of money: Medusa cancels the payment all the same
        ] as const) {
          await edit(id, quantity);
          expect(await money(id)).toEqual({ owed: total, open: [total], recorded: 0, waiting: 0 });
          expect((await parcelCash(id)).parcels[0]!.cod_amount).toBe(total);
        }
        const list = await api.get("/admin/shipments", opts());
        expect(list.data.shipments.map((s: { cod_amount: number }) => s.cod_amount)).toEqual([
          10080,
        ]);
        const entries = await audits(id);
        expect(entries).toHaveLength(2);
        expect(entries.map((e) => [e.before, e.after, e.actor_user_id])).toEqual(
          expect.arrayContaining([
            [{ owed: 10080, open: 10080 }, { owed: 15080, open: 15080 }, owner.user.id],
          ]),
        );
        expect((await advance(id)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
        // All paid, then one more: only the extra is open.
        await edit(id, 3);
        expect(await money(id)).toEqual({ owed: 5000, open: [5000], recorded: 10080, waiting: 0 });
      });

      it("edited before packing: delivered, the cash list's three amounts agree (issue 499)", async () => {
        const id = await newOrder(1);
        await edit(id, 3);
        const parcel = await pack(id, 3);
        await parcel.ship();
        await parcel.deliver();
        // Certain there only with one open payment, equal to the balance and to what the parcel
        // was sent out to collect.
        expect(await money(id)).toEqual({ owed: 15080, open: [15080], recorded: 0, waiting: 0 });
        expect((await parcelCash(id)).parcels[0]!.sent).toBe(15080);
        const list = (await api.get("/admin/cod-cash", opts())).data;
        expect(JSON.stringify(list)).toContain(`"amount":15080`);
      });
      /**
       * The parcel left to collect `(quantity × 5,000) + 80`; `to` stay with the customer, the rest
       * came back. (Medusa refuses an edit below what is packed.)
       */
      const lowered = async (quantity: number, to: number) => {
        const id = await newOrder(quantity);
        const parcel = await pack(id, quantity);
        await parcel.ship();
        await parcel.deliver();
        await bringBack(id, quantity - to);
        return id;
      };

      it("total down after the parcel left: staff record all of it, or only the new amount, once", async () => {
        const full = await lowered(3, 1);
        const lower = await lowered(3, 1);
        const down = { owed: 5080, open: [15080], recorded: 0, waiting: 0 };
        for (const id of [full, lower]) {
          expect(await money(id)).toEqual(down);
          expect((await api.get(`/admin/orders/${id}/cash-collected`, opts())).data).toEqual({
            cash: {
              open: 15080,
              owed: 5080,
              record: { kind: "first", amount: 15080 },
              waiting: false,
              on_its_way: false,
              give_up: null,
            },
          });
          // No other amount, here or with Medusa's own route: that would leave a rest open.
          for (const amount of [0, 5079, 10080, 15081]) {
            expect((await collected(id, amount)).status).toBe(409);
          }
          for (const amount of [5080, 15079]) {
            const refused = await capture(id, amount);
            expect([refused.status, refused.data.code]).toEqual([409, "collected_less"]);
          }
          expect(await money(id)).toEqual(down);
        }
        // Never a certain amount in the list.
        expect(await cashRows()).toEqual([
          [full, null],
          [lower, null],
        ]);

        const refund = jest.spyOn(getContainer().resolve(Modules.PAYMENT), "refundPayment");
        expect((await collected(full, 15080)).status).toBe(200);
        // More than the order owes: the Owner refunds it, nothing does that by itself.
        expect(await money(full)).toEqual({ owed: -10000, open: [], recorded: 15080, waiting: 0 });
        expect((await collected(lower, 5080)).status).toBe(200);
        expect(await money(lower)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });
        expect(refund).not.toHaveBeenCalled();
        expect(await cashRows()).toEqual([]);
        for (const [id, received] of [
          [full, 15080],
          [lower, 5080],
        ] as const) {
          for (const amount of [15080, 5080, 0]) {
            expect((await collected(id, amount)).status).toBe(409); // a repeat records nothing
          }
          expect((await money(id)).recorded).toBe(received);
          const entries = await getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.cash_received", entity_id: id });
          expect(entries.map((e) => [e.before, e.after, e.actor_user_id])).toEqual([
            [{ to_collect: 15080, owed: 5080 }, { customer_paid: received }, owner.user.id],
          ]);
        }
      });

      it("two staff at once, with the same or the other choice: one of them is recorded", async () => {
        for (const amounts of [
          [15080, 5080],
          [5080, 5080],
        ] as const) {
          const id = await lowered(3, 1);
          const answers = await Promise.all(amounts.map((amount) => collected(id, amount)));
          expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
          const won = amounts[answers.findIndex((a) => a.status === 200)]!;
          expect(await money(id)).toEqual({
            owed: 5080 - won,
            open: [],
            recorded: won,
            waiting: 0,
          });
        }
      });

      it("the customer paid nothing: in the activity log, and the cash list still shows it", async () => {
        const { order, orderToken, headers } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const { id } = order;
        const parcel = await pack(id, 1);
        await parcel.ship();
        await parcel.deliver();
        const r = await beginReturn(id, 1);
        await post(`/admin/returns/${r.id}/request`);
        await receive(r);
        await credit(id, 80);
        expect(await money(id)).toEqual({ owed: 0, open: [5080], recorded: 0, waiting: 0 });

        const list = async () => (await api.get("/admin/cod-cash", opts())).data;
        expect(await list()).toMatchObject({
          orders: [{ order_id: id, amount: null }],
          paid_less: [],
        });
        expect((await collected(id, 0)).status).toBe(200);
        expect((await collected(id, 0)).status).toBe(409);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 0, waiting: 0 });
        expect((await received(id)).map((e) => [e.before, e.after, e.actor_user_id])).toEqual([
          [{ to_collect: 5080, owed: 0 }, { customer_paid: 0 }, owner.user.id],
        ]);
        const shown = {
          order_id: id,
          courier: "Pathao",
          tracking_number: "TRACK-001",
          to_collect: 5080,
          paid: 0,
          late: 0,
          recorded: 0,
          payment_id: expect.any(String),
          recorded_by: owner.user.email,
          recorded_at: expect.any(String),
        };
        expect(await list()).toMatchObject({ orders: [], paid_less: [shown] });

        // Who recorded it is for staff only.
        const store = (fields: string) =>
          api.get(`/store/orders/${id}?fields=${fields}`, {
            headers: { ...headers, "x-order-token": orderToken },
            validateStatus: () => true,
          });
        const seen = await store("*payment_collections.payments");
        expect(seen.status).toBe(200);
        const asked = await store("%2Bpayment_collections.payments.payment_session.metadata");
        expect(JSON.stringify([seen.data, asked.data])).not.toMatch(/paid_less|to_collect/);

        // The order changes again: only what is new is open, and the record of before stays.
        await edit(id, 2);
        const now = await money(id);
        expect([now.open, now.waiting]).toEqual([[now.owed], 0]);
        expect(
          (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data.cash,
        ).toMatchObject({
          open: now.owed,
          owed: now.owed,
        });
        expect((await list()).paid_less).toMatchObject([shown]);
      });

      const giveUp = (id: string, body: object, staff = owner) =>
        api.post(`/admin/orders/${id}/give-up-delivery`, body, {
          headers: staff.headers,
          validateStatus: () => true,
        });
      const offered = async (id: string) =>
        (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data.cash?.give_up;
      const NOTE = "Refused at the door";

      it("the Owner gives up the delivery charge: once, with a note, and everything adds up (issue 1942)", async () => {
        const { order, orderToken, headers } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 2,
        });
        const { id } = order;
        const parcel = await pack(id, 2);
        await parcel.ship();
        await parcel.deliver();
        await bringBack(id, 1);
        // Goods are still with the customer: not a way to lower an order.
        expect(await offered(id)).toBeNull();
        expect((await giveUp(id, { amount: 5080, note: NOTE })).status).toBe(409);
        await bringBack(id, 1);
        expect(await money(id)).toEqual({ owed: 80, open: [10080], recorded: 0, waiting: 0 });
        expect(await offered(id)).toBe(80);

        for (const role of ["manager", "accounts"] as const) {
          const staff = await staffUser(getContainer(), role);
          expect((await giveUp(id, { amount: 80, note: NOTE }, staff)).status).toBe(403);
        }
        for (const body of [
          { amount: 80 },
          { amount: 80, note: "  " },
          { amount: 0, note: NOTE },
        ]) {
          expect((await giveUp(id, body)).status).toBe(400);
        }
        expect((await giveUp(id, { amount: 79, note: NOTE })).status).toBe(409);
        expect(await money(id)).toEqual({ owed: 80, open: [10080], recorded: 0, waiting: 0 });

        const mails = async () =>
          (await getContainer().resolve(Modules.NOTIFICATION).listNotifications({})).length;
        const mailsBefore = await mails();
        const refund = jest.spyOn(getContainer().resolve(Modules.PAYMENT), "refundPayment");
        const answers = await Promise.all([1, 2].map(() => giveUp(id, { amount: 80, note: NOTE })));
        expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 0, waiting: 0 });
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBe(409);
        expect(refund).not.toHaveBeenCalled();
        await new Promise((r) => setTimeout(r, 1000));
        expect(await mails()).toBe(mailsBefore);

        const log = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.delivery_given_up", entity_id: id });
        expect(log.map((e) => [e.before, e.after, e.actor_user_id])).toEqual([
          [{ to_collect: 10080, owed: 80 }, { given_up: 80, note: NOTE }, owner.user.id],
        ]);
        expect((await api.get("/admin/cod-cash", opts())).data).toMatchObject({
          orders: [],
          paid_less: [
            {
              order_id: id,
              to_collect: 10080,
              paid: 0,
              given_up: { amount: 80, note: NOTE },
              recorded_by: owner.user.email,
            },
          ],
        });

        // Invoice, customer and admin say the same; the note is for staff only.
        const [invoice] = await buildInvoices(getContainer(), [id], "en");
        expect(invoice).toMatchObject({
          subtotal: 10000,
          returned: 10000,
          shipping: 80,
          adjustment: -80,
          total: 0,
        });
        const seen = await api.get(
          `/store/orders/${id}?fields=total,credit_line_total,payment_status,*credit_lines`,
          { headers: { ...headers, "x-order-token": orderToken } },
        );
        expect(seen.data.order).toMatchObject({ total: 0, credit_line_total: 80 });
        expect(seen.data.order.payment_status).not.toMatch(/refund/);
        expect(JSON.stringify(seen.data)).not.toMatch(/given_up|Refused at/);
        const admin = (
          await api.get(`/admin/orders/${id}?fields=total,payment_status,*summary`, opts())
        ).data.order;
        expect(admin.total).toBe(0);
        expect(admin.payment_status).toBe(seen.data.order.payment_status);
        expect(admin.summary.refunded_total ?? 0).toBe(0);

        // Changed again: only what is new is open; the 80 is not asked for again.
        await edit(id, 3);
        expect(await money(id)).toEqual({ owed: 5000, open: [5000], recorded: 0, waiting: 0 });
        expect(await offered(id)).toBeNull();
      });

      it("the same with a discount on the goods: the lines still add up to 0", async () => {
        await getContainer()
          .resolve(Modules.PROMOTION)
          .createPromotions({
            code: "GOODS10",
            type: "standard",
            status: "active",
            is_automatic: true,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
            },
          });
        const id = await lowered(1, 0);
        expect(await money(id)).toMatchObject({ owed: 80, open: [4580] });
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBe(200);
        const [i] = await buildInvoices(getContainer(), [id], "en");
        expect(i).toMatchObject({ discount: 500, shipping: 80, adjustment: -80, total: 0 });
        expect(i!.subtotal - i!.discount - i!.returned + i!.shipping + i!.adjustment).toBe(0);
      });

      it("an amount that is not whole taka: exactly what is owed is given up", async () => {
        const id = await lowered(1, 0);
        // The cart rounds discounts (issue 2046); a change of a placed order does not.
        await credit(id, 0.4);
        expect((await money(id)).owed).toBe(79.6);
        expect(await offered(id)).toBe(80);
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 0, waiting: 0 });
        const [i] = await buildInvoices(getContainer(), [id], "en");
        expect(i!.total).toBe(0);
        expect(await lessRow(id)).toMatchObject({ given_up: { amount: 80, note: NOTE } });
      });

      it("giving up is not offered with money received, a parcel on its way, or for a showroom order", async () => {
        const paid = await newOrder(1);
        expect((await advance(paid, 50)).status).toBe(200);
        const parcel = await pack(paid, 1);
        await parcel.ship();
        await parcel.deliver();
        await bringBack(paid, 1);
        expect(await offered(paid)).toBeNull();
        expect((await giveUp(paid, { amount: 30, note: NOTE })).status).toBe(409);

        const way = await newOrder(2);
        const first = await pack(way, 1);
        const second = await pack(way, 1);
        await first.ship();
        await second.ship();
        await first.deliver();
        await bringBack(way, 1);
        await credit(way, 5000);
        expect((await money(way)).owed).toBe(80);
        expect(await offered(way)).toBeNull();
        expect((await giveUp(way, { amount: 80, note: NOTE })).status).toBe(409);

        const shop = await newOrder(1, SHOWROOM_PROVIDER, STORE_PICKUP);
        await (await pack(shop, 1)).deliver();
        await credit(shop, 4920);
        expect(await offered(shop)).toBeNull();
        expect((await giveUp(shop, { amount: 80, note: NOTE })).status).toBe(409);
      });

      it("a stop after the credit line: “Paid nothing” finishes it, and nothing is given up twice", async () => {
        const id = await lowered(1, 0);
        const module = getContainer().resolve(Modules.PAYMENT);
        jest.spyOn(module, "cancelPayment").mockRejectedValue(new Error("stopped"));
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBeGreaterThanOrEqual(500);
        jest.restoreAllMocks();
        expect(await money(id)).toEqual({ owed: 0, open: [5080], recorded: 0, waiting: 0 });
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBe(409);
        expect((await collected(id, 0)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 0, waiting: 0 });
        expect(await lessRow(id)).toMatchObject({
          paid: 0,
          given_up: { amount: 80, note: NOTE },
          overpaid: false,
        });
      });

      it("showroom, all of it returned and nothing paid: nothing stays open", async () => {
        const id = await newOrder(1, SHOWROOM_PROVIDER, STORE_PICKUP);
        await (await pack(id, 1)).deliver();
        const r = await beginReturn(id, 1);
        await post(`/admin/returns/${r.id}/request`);
        await receive(r);
        expect(await money(id)).toEqual({ owed: 0, open: [5000], recorded: 0, waiting: 0 });
        expect((await collected(id, 0)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 0, waiting: 0 });
        expect((await received(id)).map((e) => e.after)).toEqual([{ customer_paid: 0 }]);
      });

      it("a return asked for but not received: the amounts of that moment count, before and after", async () => {
        const choice = async (id: string) => {
          const { cash } = (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data;
          return cash && { open: cash.open, owed: cash.owed };
        };
        const start = async () => {
          const id = await lowered(3, 2);
          const r = await beginReturn(id, 1);
          await post(`/admin/returns/${r.id}/request`);
          expect(await choice(id)).toEqual({ open: 15080, owed: 10080 });
          return { id, r };
        };
        // Chosen while the return is on its way back: later the Owner owes the customer 5,000, and
        // nothing asks for cash again.
        const first = await start();
        expect((await collected(first.id, 5080)).status).toBe(409);
        expect((await collected(first.id, 10080)).status).toBe(200);
        expect(await choice(first.id)).toBeNull();
        await receive(first.r);
        expect(await choice(first.id)).toBeNull();
        const paid = { owed: -5000, open: [], recorded: 10080, waiting: 0 };
        expect(await money(first.id)).toEqual(paid);
        expect((await collected(first.id, 5080)).status).toBe(409);
        // The page was loaded before the return came in: the amount it shows is refused.
        const second = await start();
        await receive(second.r);
        expect((await collected(second.id, 10080)).status).toBe(409);
        expect(await choice(second.id)).toEqual({ open: 15080, owed: 5080 });
        expect((await collected(second.id, 5080)).status).toBe(200);
        expect(await money(second.id)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });
        // Up later: an ordinary open amount, with no choice between two.
        await edit(second.id, 4);
        const { open, owed } = (await choice(second.id)) as { open: number; owed: number };
        expect(open).toBe(owed);
        expect((await money(second.id)).open).toEqual([owed]);
        expect((await cashRows()).map(([id]) => id)).not.toContain(first.id);
      });

      it("only the new amount paid: invoice, the customer's order and the admin say the same", async () => {
        const { order, orderToken, headers } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 3,
        });
        const { id } = order;
        const parcel = await pack(id, 3);
        await parcel.ship();
        await parcel.deliver();
        await bringBack(id, 2);
        expect((await collected(id, 5080)).status).toBe(200);

        const [invoice] = await buildInvoices(getContainer(), [id], "en");
        const customer = (
          await api.get(`/store/orders/${id}?fields=total,payment_status`, {
            headers: { ...headers, "x-order-token": orderToken },
          })
        ).data.order;
        const fields = "total,payment_status,*summary,*payment_collections";
        const admin = (await api.get(`/admin/orders/${id}?fields=${fields}`, opts())).data.order;
        expect([invoice!.total, customer.total, admin.total]).toEqual([5080, 5080, 5080]);
        expect([customer.payment_status, admin.payment_status]).toEqual(["captured", "captured"]);
        // Medusa offers "Mark as paid" only for a collection that waits, or for a rest.
        expect(admin.summary).toMatchObject({ pending_difference: 0, paid_total: 5080 });
        const collections = admin.payment_collections as { status: string; amount: number }[];
        const live = collections.filter((c) => c.status !== "canceled");
        expect(live.map((c) => [c.status, c.amount])).toEqual([["completed", 5080]]);
      });

      it("replacing the payment fails: the old one stays, and staff can choose again", async () => {
        const module = getContainer().resolve(Modules.PAYMENT);
        const error = jest.spyOn(getContainer().resolve(ContainerRegistrationKeys.LOGGER), "error");
        // The new one cannot be opened; the old one cannot be closed.
        for (const step of ["authorizePaymentSession", "cancelPayment"] as const) {
          const id = await lowered(3, 1);
          const old = await openPayment(id);
          const fail = jest.spyOn(module, step);
          for (let i = 0; i < 3; i++) fail.mockRejectedValueOnce(new Error("test failure"));
          expect((await collected(id, 5080)).status).toBe(500);
          fail.mockRestore();
          expect([step, await money(id)]).toEqual([
            step,
            { owed: 5080, open: [15080], recorded: 0, waiting: 0 },
          ]);
          expect(await openPayment(id)).toBe(old);
          expect(await received(id)).toEqual([]);
          expect(error.mock.calls.map(([line]) => String(line))).toContain(
            `[jobs] ALERT cash payment not replaced: ids=${id}`,
          );
          expect((await collected(id, 5080)).status).toBe(200);
          expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });
        }
      });

      it("a step that fails once is tried again; a failed record leaves the new amount to record", async () => {
        const module = getContainer().resolve(Modules.PAYMENT);
        for (const step of ["authorizePaymentSession", "cancelPayment"] as const) {
          const again = await lowered(3, 1);
          const once = jest.spyOn(module, step).mockRejectedValueOnce(new Error("test failure"));
          expect((await collected(again, 5080)).status).toBe(200);
          once.mockRestore();
          const paid = { owed: 0, open: [], recorded: 5080, waiting: 0 };
          expect([step, await money(again)]).toEqual([step, paid]);
        }
        // An error after the money was saved: recorded once, also when it is pressed again.
        const saved = await lowered(3, 1);
        const book = jest
          .spyOn(getContainer().resolve(Modules.ORDER), "addOrderTransactions")
          .mockRejectedValueOnce(new Error("test failure"));
        expect((await collected(saved, 5080)).status).toBe(200);
        expect(book).toHaveBeenCalledTimes(2);
        book.mockRestore();
        expect((await collected(saved, 5080)).status).toBe(409);
        expect(await money(saved)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });
        const id = await lowered(3, 1);
        const take = jest
          .spyOn(module, "capturePayment")
          .mockRejectedValueOnce(new Error("test failure"));
        expect((await collected(id, 5080)).status).toBe(500);
        take.mockRestore();
        // What was to be collected, who chose and what they chose is known all the same.
        expect((await received(id)).map((e) => [e.before, e.after, e.actor_user_id])).toEqual([
          [{ to_collect: 15080, owed: 5080 }, { customer_paid: 5080 }, owner.user.id],
        ]);
        expect(await paidLess(id)).toEqual([[15080, 5080]]);
        // The new amount is open now, as on any order: its usual button records it.
        expect(await money(id)).toEqual({ owed: 5080, open: [5080], recorded: 0, waiting: 0 });
        expect((await capture(id, 5080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });
        // Recording it later hides nothing.
        expect(await received(id)).toHaveLength(1);
        expect(await paidLess(id)).toEqual([[15080, 5080]]);
      });

      it("what the customer paid: only with payments.mark_paid, before a delivery not at all, and a whole amount", async () => {
        const manager = await staffUser(getContainer(), "order_manager");
        const id = await lowered(2, 1);
        expect((await collected(id, 5080, manager)).status).toBe(403);
        for (const amount of [undefined, -1, 5080.5, "5080"]) {
          const body = { amount, open: 10080 };
          expect((await send(`/admin/orders/${id}/cash-collected`, body)).status).toBe(400);
        }
        const without = await send(`/admin/orders/${id}/cash-collected`, { amount: 5080 });
        expect(without.status).toBe(400);
        expect((await collected("order_unknown", 5080)).status).toBe(409);
        const onItsWay = await newOrder(2);
        await (await pack(onItsWay, 2)).ship();
        await credit(onItsWay, 5000);
        expect((await collected(onItsWay, 5080)).status).toBe(409);
        expect((await money(onItsWay)).open).toEqual([10080]);
        expect((await money(id)).open).toEqual([10080]);
      });

      it("money that comes in after the delivery charge was given up is recorded, and nothing is asked for", async () => {
        const id = await lowered(1, 0);
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBe(200);
        expect((await later(id, 80, 5080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -80, open: [], recorded: 80, waiting: 0 });
        expect(await lessRow(id)).toMatchObject({
          paid: 0,
          late: 80,
          given_up: { amount: 80, note: NOTE },
          overpaid: true,
        });
        expect((await giveUp(id, { amount: 80, note: NOTE })).status).toBe(409);
      });

      it("later money: in parts, never more than is missing, no refund, and in the log", async () => {
        const id = await lowered(3, 1);
        expect((await collected(id, 5080)).status).toBe(200);
        const refund = jest.spyOn(getContainer().resolve(Modules.PAYMENT), "refundPayment");
        expect((await later(id, 10001, 10000)).status).toBe(409);
        expect((await later(id, 4000, 9999)).status).toBe(409);
        const accounts = await staffUser(getContainer(), "accounts");
        const both = await Promise.all([1, 2].map(() => later(id, 4000, 10000, accounts)));
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await money(id)).toEqual({ owed: -4000, open: [], recorded: 9080, waiting: 0 });
        expect(await lessRow(id)).toMatchObject({ to_collect: 15080, paid: 5080, late: 4000 });
        expect((await later(id, 6001, 6000)).status).toBe(409);
        expect((await later(id, 6000, 6000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -10000, open: [], recorded: 15080, waiting: 0 });
        expect((await later(id, 1, 0)).status).toBe(400);
        expect(refund).not.toHaveBeenCalled();
        expect(await cashRows()).toEqual([]);
        const entries = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.late_cash_received", entity_id: id });
        expect(entries.map((e) => [e.before, e.after, e.actor_user_id])).toEqual(
          expect.arrayContaining([
            [
              { to_collect: 15080, received: 5080 },
              { late: 4000, received: 9080 },
              accounts.user.id,
            ],
            [{ to_collect: 15080, received: 9080 }, { late: 6000, received: 15080 }, owner.user.id],
          ]),
        );
        expect(entries).toHaveLength(2);
      });

      it("later money: a failure or a stop in the middle leaves nothing recorded, and it can be tried again", async () => {
        const id = await lowered(3, 1);
        expect((await collected(id, 5080)).status).toBe(200);
        const module = getContainer().resolve(Modules.PAYMENT);
        const failed = { owed: 0, open: [], recorded: 5080, waiting: 0 };
        const capturing = jest
          .spyOn(module, "capturePayment")
          .mockRejectedValueOnce(new Error("test failure"));
        expect((await later(id, 4000, 10000)).status).toBe(500);
        capturing.mockRestore();
        expect(await money(id)).toEqual(failed);
        // Stopped before the money was recorded: the payment that was opened for it is still there.
        const close = jest
          .spyOn(module, "cancelPayment")
          .mockRejectedValueOnce(new Error("test stop"));
        const again = jest
          .spyOn(module, "capturePayment")
          .mockRejectedValueOnce(new Error("test stop"));
        expect((await later(id, 4000, 10000)).status).toBe(500);
        close.mockRestore();
        again.mockRestore();
        expect(await money(id)).toMatchObject({ open: [4000], recorded: 5080 });
        expect((await later(id, 3000, 10000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: -3000, open: [], recorded: 8080 });
        expect(await lessRow(id)).toMatchObject({ late: 3000 });
      });

      it("later money: nothing stays open when a step before the money fails, or staff choose again after a stop", async () => {
        const id = await lowered(3, 1);
        expect((await collected(id, 5080)).status).toBe(200);
        const module = getContainer().resolve(Modules.PAYMENT);
        const collections = async () =>
          (
            await graph<Money>(["payment_collections.status", "payment_collections.id"], id)
          ).payment_collections.filter((c) => ["not_paid", "awaiting"].includes(c.status));
        for (const step of ["createPaymentSession", "authorizePaymentSession"] as const) {
          jest.spyOn(module, step).mockRejectedValueOnce(new Error("test failure"));
          expect([step, (await later(id, 4000, 10000)).status]).toEqual([step, 500]);
          // Medusa's "Mark as paid" would record what is left there.
          expect([step, await collections()]).toEqual([step, []]);
          expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });
        }
        // A stop leaves the payment open; "Paid nothing" for it is no second row of missing money.
        jest.spyOn(module, "capturePayment").mockRejectedValueOnce(new Error("test stop"));
        jest.spyOn(module, "cancelPayment").mockRejectedValueOnce(new Error("test stop"));
        expect((await later(id, 4000, 10000)).status).toBe(500);
        expect((await money(id)).open).toEqual([4000]);
        expect((await collected(id, 0)).status).toBe(200);
        expect(await paidLess(id)).toEqual([[15080, 5080]]);
        expect(await lessRow(id)).toMatchObject({ late: 0, recorded: 5080 });
        expect((await later(id, 10000, 10000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ open: [], recorded: 15080 });
      });

      it("the same cash, by one person as an advance or received and by another as later money: recorded once", async () => {
        const raised = async () => {
          const id = await lowered(3, 1);
          expect((await collected(id, 5080)).status).toBe(200);
          await edit(id, 4);
          expect(await money(id)).toMatchObject({ open: [5000], recorded: 5080 });
          return id;
        };
        const id = await raised();
        const { payment_id, recorded } = await lessRow(id);
        // The added product is not delivered yet, so its money can only be an advance (issue 2100).
        expect(refusedAs(await collected(id, 5000))).toEqual([409, "not_delivered"]);
        expect((await advance(id, 5000)).status).toBe(200);
        const body = { payment_id, amount: 5000, missing: 10000, recorded };
        const refused = await send(`/admin/orders/${id}/late-cash`, body);
        expect([refused.status, refused.data.code]).toEqual([409, "cash_changed"]);
        expect((await money(id)).recorded).toBe(10080);
        // The page loaded again: more of it may really have come in.
        expect((await later(id, 5000, 10000)).status).toBe(200);

        // The other way round: "Cash received" from a page that was open before the later money.
        const other = await raised();
        expect((await later(other, 4000, 10000)).status).toBe(200);
        expect(await money(other)).toMatchObject({ open: [1000], recorded: 9080 });
        for (const amount of [5000, 1000]) {
          const late = await send(`/admin/orders/${other}/cash-collected`, { amount, open: 5000 });
          expect([late.status, late.data.code]).toEqual([409, "cash_changed"]);
        }
        expect((await money(other)).recorded).toBe(9080);
      });

      it("later money: only with payments.mark_paid, a whole amount, and only for a recorded choice", async () => {
        const id = await lowered(3, 1);
        expect((await collected(id, 5080)).status).toBe(200);
        const staff = await staffUser(getContainer(), "order_manager");
        expect((await later(id, 4000, 10000, staff)).status).toBe(403);
        for (const amount of [0, -5, 10.5, "100"]) {
          expect((await later(id, amount, 10000)).status).toBe(400);
        }
        const other = await lowered(3, 1);
        const wrong = await send(`/admin/orders/${other}/late-cash`, {
          payment_id: (await lessRow(id)).payment_id,
          amount: 100,
          missing: 10000,
          recorded: 5080,
        });
        expect(wrong.status).toBe(409);
        expect((await money(id)).recorded).toBe(5080);
      });

      it("later money on an order that was changed again: the open payment follows what is owed", async () => {
        const id = await lowered(3, 1);
        expect((await collected(id, 5080)).status).toBe(200);
        await edit(id, 4);
        const { open } = await money(id);
        expect(open).toEqual([5000]);
        expect((await later(id, 4000, 10000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 1000, open: [1000], recorded: 9080, waiting: 0 });
      });

      it("a wrong choice of the lower amount stays visible: the difference may be missing money", async () => {
        const wrong = await lowered(3, 1);
        const right = await lowered(3, 1);
        expect((await collected(wrong, 5080)).status).toBe(200);
        expect((await collected(right, 15080)).status).toBe(200);
        expect(await paidLess(wrong)).toEqual([[15080, 5080]]);
        expect(await paidLess(right)).toEqual([]);
      });

      it("a service handed over before the edit does not keep the old amount open", async () => {
        const id = await newOrder(3);
        const orders = getContainer().resolve(Modules.ORDER);
        // One line stands for a service and a product: what it says when it is packed decides.
        await orders.updateOrderLineItems(await itemOf(id), { requires_shipping: false });
        const service = await pack(id, 1);
        await orders.updateOrderLineItems(await itemOf(id), { requires_shipping: true });
        await service.deliver();
        await edit(id, 2);
        expect(await money(id)).toEqual({ owed: 10080, open: [10080], recorded: 0, waiting: 0 });
      });

      it("money received before an edit is not asked for again, and below it nothing is open", async () => {
        const id = await newOrder(2);
        expect((await advance(id, 6000)).status).toBe(200);
        await edit(id, 3);
        expect(await money(id)).toEqual({ owed: 9080, open: [9080], recorded: 6000, waiting: 0 });
        expect(cancelBlock(await graph<CancelRow>(CANCEL_FIELDS, id))).toBe("paid_online");
        await edit(id, 1);
        expect(await money(id)).toEqual({ owed: -920, open: [], recorded: 6000, waiting: 0 });
        // Nothing was refunded: staff do that.
        const { payment_collections } = await payments(id);
        const paid = payment_collections
          .flatMap((c) => c.payments)
          .find((p) => p.captures.length > 0)!;
        await post(`/admin/payments/${paid.id}/refund`, { amount: 920 });
        expect((await money(id)).owed).toBe(0);
      });

      it("a credit line: the open amount goes down with it", async () => {
        const id = await newOrder(1);
        await post(`/admin/orders/${id}/credit-lines`, {
          amount: 500,
          reference: "goodwill",
          reference_id: "test",
        });
        expect(await money(id)).toEqual({ owed: 4580, open: [4580], recorded: 0, waiting: 0 });
      });

      it("delivered, not recorded, then a return: the cash is recorded in full and staff refund", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await parcel.ship();
        await parcel.deliver();
        const full = { owed: 10080, open: [10080], recorded: 0, waiting: 0 };

        // Asked for (all that a customer's own request does): nothing about the money changes.
        const asked = await beginReturn(id, 1);
        expect(await money(id)).toEqual(full);
        await post(`/admin/returns/${asked.id}/request`);
        expect(await money(id)).toEqual(full);
        await post(`/admin/returns/${asked.id}/cancel`);
        expect(await money(id)).toEqual(full);

        const again = await beginReturn(id, 1);
        await post(`/admin/returns/${again.id}/request`);
        await receive(again);
        expect(await money(id)).toEqual({ ...full, owed: 5080 });
        // Not certain for a list, never the lower amount.
        expect((await parcelCash(id)).parcels[0]).toMatchObject({ cod_amount: null, sent: 10080 });
        expect((await capture(id)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 10080, waiting: 0 });
      });

      it("return accepted after the parcel left, before delivery: the same", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await parcel.ship();
        const r = await beginReturn(id, 1);
        await post(`/admin/returns/${r.id}/request`);
        expect((await money(id)).open).toEqual([10080]);
        expect((await parcelCash(id)).parcels[0]).toMatchObject({ cod_amount: 10080, sent: 10080 });
        await parcel.deliver();
        await receive(r);
        expect(await money(id)).toEqual({ owed: 5080, open: [10080], recorded: 0, waiting: 0 });
        expect((await capture(id)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 10080, waiting: 0 });
      });

      it("total up after the parcel left: what the courier collected first, then the rest", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await parcel.ship();
        await edit(id, 3);
        expect(await money(id)).toEqual({ owed: 15080, open: [15080], recorded: 0, waiting: 0 });
        expect(await parcelCash(id)).toMatchObject({
          parcels: [{ cod_amount: null, sent: 10080 }],
          uncollected: 5000,
        });
        await parcel.deliver();
        // Medusa's own button would record all of it.
        const [open] = (await money(id)).open;
        for (const amount of [undefined, open, 10079, 10080]) {
          const refused = await capture(id, amount);
          expect([refused.status, refused.data.code]).toEqual([409, "collected_less"]);
          expect(refused.data.message).toContain("records 10080 taka");
        }
        for (const amount of [10079, 15080]) {
          expect((await collected(id, amount)).status).toBe(409);
        }
        expect((await collected(id, 10080)).status).toBe(200);
        const entries = await received(id, "payment.cash_received");
        expect(entries.map((e) => [e.before, e.after])).toEqual([
          [{ to_collect: 10080, owed: 15080 }, { customer_paid: 10080 }],
        ]);
        expect(await money(id)).toEqual({ owed: 5000, open: [5000], recorded: 10080, waiting: 0 });
        // The courier's money is in: a return now lowers the rest, down to nothing.
        const r = await beginReturn(id, 1);
        await post(`/admin/returns/${r.id}/request`);
        expect((await money(id)).open).toEqual([5000]);
        await receive(r);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });

      it("a higher price after the parcel left, and no other parcel to come: first and then the rest", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await parcel.ship();
        await post("/admin/order-edits", { order_id: id });
        await post(`/admin/order-edits/${id}/items/item/${await itemOf(id)}`, {
          quantity: 2,
          unit_price: 6000,
        });
        await post(`/admin/order-edits/${id}/confirm`);
        await parcel.deliver();
        expect(await next(id)).toMatchObject({ record: { kind: "first", amount: 10080 } });
        expect((await collected(id, 10080)).status).toBe(200);
        expect(await next(id)).toMatchObject({ record: { kind: "rest", amount: 2000 } });
        expect((await collected(id, 2000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 12080, waiting: 0 });
      });

      it("showroom: edited, then handed over and all of it returned before the payment is recorded", async () => {
        const id = await newOrder(1, SHOWROOM_PROVIDER, STORE_PICKUP);
        await edit(id, 2);
        expect(await money(id)).toEqual({ owed: 10000, open: [10000], recorded: 0, waiting: 0 });
        await (await pack(id, 2)).deliver();
        const r = await beginReturn(id, 2);
        await post(`/admin/returns/${r.id}/request`);
        await receive(r);
        expect(await money(id)).toEqual({ owed: 0, open: [10000], recorded: 0, waiting: 0 });
      });

      it("two confirms, or a confirm and an advance, at once: one open payment, no money twice", async () => {
        const id = await newOrder(1);
        await beginEdit(id, 2);
        const both = await Promise.all([
          send(`/admin/order-edits/${id}/confirm`),
          send(`/admin/order-edits/${id}/confirm`),
        ]);
        expect(both.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
        expect(await money(id)).toEqual({ owed: 10080, open: [10080], recorded: 0, waiting: 0 });

        await beginEdit(id, 3);
        await Promise.all([send(`/admin/order-edits/${id}/confirm`), advance(id)]);
        const after = await money(id);
        expect([after.owed + after.recorded, after.open]).toEqual([15080, [after.owed]]);
      });

      it("waits for the order's lock", async () => {
        const id = await newOrder(1);
        await beginEdit(id, 2);
        let answered = false;
        let confirm: Promise<unknown> | undefined;
        await withOrderMetadataLock(getContainer(), id, async () => {
          confirm = send(`/admin/order-edits/${id}/confirm`).then(() => (answered = true));
          await new Promise((r) => setTimeout(r, 1500));
          expect(answered).toBe(false);
        });
        await confirm;
        expect((await money(id)).open).toEqual([10080]);
      });

      it("a failure is tried again; after three the edit stands and the owner gets the alert", async () => {
        const id = await newOrder(1);
        const module = getContainer().resolve(Modules.PAYMENT);
        const authorize = jest.spyOn(module, "authorizePaymentSession");
        authorize.mockRejectedValueOnce(new Error("test failure"));
        await edit(id, 2);
        expect(await money(id)).toEqual({ owed: 10080, open: [10080], recorded: 0, waiting: 0 });

        const error = jest.spyOn(getContainer().resolve(ContainerRegistrationKeys.LOGGER), "error");
        for (let i = 0; i < 3; i++) authorize.mockRejectedValueOnce(new Error("test failure"));
        await edit(id, 3);
        expect((await money(id)).open).toEqual([]);
        // The text infra/scripts/log-alerts.sh looks for, with the record id only.
        const alerts = error.mock.calls
          .map(([line]) => String(line))
          .filter((line) => line.includes("[jobs] ALERT"));
        expect(alerts).toEqual([
          `[jobs] ALERT cash payment not opened after an order change: ids=${id}`,
        ]);
        // The next edit puts it right.
        await edit(id, 2);
        expect(await money(id)).toEqual({ owed: 10080, open: [10080], recorded: 0, waiting: 0 });
      });

      /** Medusa's cancel fails at its last step and is undone; our step opens the payment again. */
      const undoneCancel = async (id: string) => {
        const cancel = jest
          .spyOn(getContainer().resolve(Modules.ORDER), "cancel")
          .mockRejectedValueOnce(new Error("test failure"));
        expect((await send(`/admin/orders/${id}/cancel`)).status).toBe(500);
        expect(cancel).toHaveBeenCalledTimes(1);
        cancel.mockRestore();
      };

      it("edits and undone cancels in turn: always one open payment, of the newest amount", async () => {
        const id = await newOrder(2);
        await edit(id, 3);
        await edit(id, 1);
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const session = async () => {
          const { rows } = await pg.raw(
            `select s.id, s.metadata from payment p join payment_session s on s.id = p.payment_session_id
              where p.id = ?`,
            [await openPayment(id)],
          );
          return rows[0] as { id: string; metadata: { cash_out?: number; replaces?: string } };
        };
        // As if a parcel had left to collect 5,000.
        await pg.raw(`update payment_session set metadata = '{"cash_out": 5000}' where id = ?`, [
          (await session()).id,
        ]);
        for (let i = 0; i < 2; i++) {
          const closed = await openPayment(id);
          await undoneCancel(id);
          expect(await money(id)).toEqual({ owed: 5080, open: [5080], recorded: 0, waiting: 0 });
          expect((await session()).metadata).toEqual({ cash_out: 5000, replaces: closed });
        }
        await edit(id, 3);
        expect(await money(id)).toEqual({ owed: 15080, open: [15080], recorded: 0, waiting: 0 });
        expect((await session()).metadata?.replaces).toBeUndefined();
        await undoneCancel(id);
        expect(await money(id)).toEqual({ owed: 15080, open: [15080], recorded: 0, waiting: 0 });
      });

      it("a payment left closed by a failed repair is opened again for what is owed now", async () => {
        const id = await newOrder(2);
        const module = getContainer().resolve(Modules.PAYMENT);
        const failing = async (step: "authorizePaymentSession" | "createPaymentCollections") => {
          const fail = jest.spyOn(module, step);
          for (let i = 0; i < 3; i++) fail.mockRejectedValueOnce(new Error("test failure"));
          await (step === "authorizePaymentSession" ? undoneCancel(id) : credit(id, 500));
          fail.mockRestore();
        };
        await failing("authorizePaymentSession");
        await failing("createPaymentCollections");
        expect(await money(id)).toMatchObject({ owed: 9580, open: [] });
        await undoneCancel(id);
        expect(await money(id)).toEqual({ owed: 9580, open: [9580], recorded: 0, waiting: 0 });
        expect((await advance(id)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 9580, waiting: 0 });
        const { payment_collections } = await payments(id);
        expect(payment_collections.at(-1)).toMatchObject({ status: "completed", amount: 9580 });
      });

      it("a credit line whose new payment cannot be opened: the old payment stays", async () => {
        const id = await newOrder(2);
        const fail = jest
          .spyOn(getContainer().resolve(Modules.PAYMENT), "authorizePaymentSession")
          .mockRejectedValue(new Error("test failure"));
        await credit(id, 500);
        fail.mockRestore();
        expect(await money(id)).toMatchObject({ owed: 9580, open: [10080], recorded: 0 });
        // The next change puts it right.
        await credit(id, 500);
        expect(await money(id)).toEqual({ owed: 9080, open: [9080], recorded: 0, waiting: 0 });
      });

      it("a role that may not edit orders is refused, and nothing changes", async () => {
        const id = await newOrder(1);
        await beginEdit(id, 2);
        const staff = await staffUser(getContainer(), "warehouse_stock");
        const res = await api.post(
          `/admin/order-edits/${id}/confirm`,
          {},
          { headers: staff.headers, validateStatus: () => true },
        );
        expect(res.status).toBe(403);
        expect(await money(id)).toEqual({ owed: 5080, open: [5080], recorded: 0, waiting: 0 });
      });
    });
  },
});
