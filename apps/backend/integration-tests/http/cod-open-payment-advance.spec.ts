import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  confirmOrderEditRequestWorkflow,
  createOrderPaymentCollectionWorkflow,
  processPaymentWorkflow,
} from "@medusajs/medusa/core-flows";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHOWROOM_PROVIDER, STORE_PICKUP } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import { staffUser } from "../helpers/staff";
import { cashOrderShop, type CashOrderShop } from "../helpers/cod-open-payment";

jest.setTimeout(300 * 1000);

// One correct open cash payment after an order edit, a return or a credit line (issue 1845).
// Advances, and payments beside bKash or at the showroom.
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
        payments,
        money,
        openPayment,
        advance,
        capture,
        beginEdit,
        edit,
        pack,
        parcelCash,
        audits,
        collected,
        cashRows,
        credit,
        advanceOf,
        refusedAs,
        setPayment,
        heard,
        besideBkash,
      } = shop;
      let owner: ReturnType<CashOrderShop["now"]>["owner"];
      beforeEach(() => {
        ({ owner } = shop.now());
      });

      const advances = (id: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.advance_received", entity_id: id });
      /** The order's parcel gets this courier booking, as the connector saves it. */
      const booked = async (id: string, status: string, cod_amount: number) => {
        const { fulfillments } = await graph<{ fulfillments: { id: string }[] }>(
          ["fulfillments.id"],
          id,
        );
        await getContainer()
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(fulfillments[0]!.id, {
            metadata: {
              cod_amount,
              courier_booking: { courier: "test", consignment_id: "C1", status },
            },
          });
      };

      it("before the delivery Medusa's capture is refused for every amount; after it, it records", async () => {
        const id = await newOrder(2);
        const unpaid = { owed: 10080, open: [10080], recorded: 0, waiting: 0 };
        const refused = async (en: string, bn: string) => {
          for (const amount of [undefined, 10080, 500]) {
            const res = await capture(id, amount);
            expect(refusedAs(res)).toEqual([409, "not_delivered"]);
            expect(res.data.message).toContain(en);
            expect(res.data.message).toContain(bn);
          }
          expect(await money(id)).toEqual(unpaid);
        };
        const advance = ["use “Record an advance”", "“অগ্রিম রেকর্ড করুন” ব্যবহার করুন"] as const;
        await refused(...advance);
        const parcel = await pack(id, 2);
        await refused(...advance);
        await parcel.ship();
        // No advance is possible any more, so the text names none.
        await refused("The parcel is already sent or booked", "পার্সেলটি আগেই পাঠানো হয়েছে");
        await parcel.deliver();
        expect((await capture(id)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });
      /** Medusa's own "Mark as paid", on the collection that is left to be paid. */
      const markPaid = async (id: string) => {
        const { payment_collections } = await payments(id);
        const waiting = payment_collections.find((c) => c.status !== "canceled")!;
        return send(`/admin/payment-collections/${waiting.id}/mark-as-paid`, { order_id: id });
      };
      const capturing = (payment: string) => send(`/admin/payments/${payment}/capture`);

      it("a cancelled online payment beside the cash one: the same rules", async () => {
        const id = await newOrder(2);
        const cash = await openPayment(id);
        await besideBkash(id, "cancelled");
        expect(refusedAs(await capturing(cash))).toEqual([409, "not_delivered"]);
        expect(await money(id)).toMatchObject({ owed: 10080, open: [10080], recorded: 0 });
        await pack(id, 2);
        expect(await advanceOf(id)).toMatchObject({ open: 10080, received: 0, can: true });
        expect((await advance(id, 1000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 9080, open: [9080], recorded: 1000 });
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 9080 }]);
      });

      it("a received online payment beside the cash one: refused too, and the parcel collects the rest", async () => {
        const id = await newOrder(2);
        const cash = await openPayment(id);
        await besideBkash(id, "captured");
        expect(refusedAs(await capturing(cash))).toEqual([409, "not_delivered"]);
        const parcel = await pack(id, 2);
        // The money that arrived made the cash payment what is still owed.
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 8080 }]);
        expect(await advanceOf(id)).toMatchObject({ open: 8080, received: 2000, can: true });
        expect((await advance(id, 1000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 7080, open: [7080], recorded: 3000 });
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 7080 }]);
        await parcel.ship();
        await parcel.deliver();
        expect((await capture(id, 7080)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10080 });
      });

      it("an open online payment beside the cash one: its own capture is not refused as cash", async () => {
        const id = await newOrder(2);
        const cash = await openPayment(id);
        const online = await besideBkash(id, "open");
        expect(refusedAs(await capturing(cash))).toEqual([409, "not_delivered"]);
        // Also when the two add up to what is owed, that money may still not arrive.
        await setPayment(cash, `amount = 8080, raw_amount = '{"value": "8080", "precision": 20}'`);
        await pack(id, 2);
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: null }]);
        expect(await advanceOf(id)).toMatchObject({ can: false });
        expect(refusedAs(await advance(id, 1000))).toEqual([409, "online_unsure"]);
        expect(refusedAs(await capturing(online))).not.toEqual([409, "not_delivered"]);
      });

      it("a cancelled online payment, then an edit: refused before the delivery, an advance works", async () => {
        const id = await newOrder(2);
        await besideBkash(id, "cancelled");
        await edit(id, 3);
        expect(await money(id)).toMatchObject({ owed: 15080, open: [15080], recorded: 0 });
        expect(refusedAs(await capture(id))).toEqual([409, "not_delivered"]);
        await pack(id, 3);
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 15080 }]);
        expect((await advance(id, 1000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 14080, open: [14080], recorded: 1000 });
      });

      it("the same, edited while no payment was opened again: still a cash order", async () => {
        const id = await newOrder(1);
        await besideBkash(id, "cancelled");
        await beginEdit(id, 2);
        await post(`/admin/order-edits/${id}/request`);
        await confirmOrderEditRequestWorkflow(getContainer()).run({
          input: { order_id: id, confirmed_by: "" },
        });
        const before = { owed: 10080, open: [], recorded: 0 };
        expect(await money(id)).toMatchObject(before);
        expect(refusedAs(await markPaid(id))).toEqual([409, "not_delivered"]);
        expect(await money(id)).toMatchObject(before);
        expect(await advanceOf(id)).toMatchObject({ open: 10080, received: 0, can: true });
        expect((await advance(id, 1000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 9080, open: [9080], recorded: 1000 });
      });

      describe("beside a bKash payment, against the mock gateway", () => {
        let bk: Awaited<ReturnType<typeof mockBkash>>;
        beforeEach(async () => {
          bk = await mockBkash();
          resetBkashTokens();
        });
        afterEach(() => bk.close());

        /** bKash is asked for `amount` of this cash order; the customer has not answered yet. */
        const startBkash = async (id: string, amount: number) => {
          await post("/admin/integrations/bkash", {
            values: { enabled: "on", mode: "sandbox", ...BKASH_KEYS },
          });
          const { result } = await createOrderPaymentCollectionWorkflow(getContainer()).run({
            input: { order_id: id, amount },
          });
          const session = await getContainer()
            .resolve(Modules.PAYMENT)
            .createPaymentSession(result[0]!.id, {
              provider_id: "pp_bkash_default",
              amount,
              currency_code: "bdt",
              data: {},
            });
          /** The customer pays or goes back, and the shop asks bKash what became of it. */
          return async (approved: boolean) => {
            [...bk.state.payments.values()].at(-1)!.approved = approved;
            if (!approved) {
              await expect(
                getContainer().resolve(Modules.PAYMENT).authorizePaymentSession(session.id, {}),
              ).rejects.toThrow("not authorized");
              return;
            }
            await heard("payment.captured", () =>
              processPaymentWorkflow(getContainer()).run({
                input: { action: "captured", data: { session_id: session.id, amount } },
              }),
            );
          };
        };
        const paidBkash = async (id: string, amount: number) =>
          (await startBkash(id, amount))(true);
        const online = async (id: string) =>
          (
            await graph<{ payment_collections: { payments: Record<string, unknown>[] }[] }>(
              ["payment_collections.payments.*", "payment_collections.payments.captures.amount"],
              id,
            )
          ).payment_collections
            .flatMap((c) => c.payments)
            .filter((p) => p.provider_id === "pp_bkash_default");

        it("part received online: an edit opens the cash for the rest, bKash is not asked", async () => {
          const id = await newOrder(2);
          await paidBkash(id, 2000);
          await pack(id, 2);
          expect(await money(id)).toMatchObject({ owed: 8080, open: [8080], recorded: 2000 });
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 8080 }]);
          const before = await online(id);
          const asked = bk.requests.length;
          await edit(id, 2); // nothing changed
          expect(await money(id)).toMatchObject({ owed: 8080, open: [8080], recorded: 2000 });
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 8080 }]);
          await edit(id, 3);
          expect(await money(id)).toMatchObject({ owed: 13080, open: [13080], recorded: 2000 });
          expect((await advance(id, 1000)).status).toBe(200);
          // An advance on a payment that an edit then closes is counted once.
          await edit(id, 4);
          expect(await money(id)).toMatchObject({ owed: 17080, open: [17080], recorded: 3000 });
          expect(await advanceOf(id)).toMatchObject({ open: 17080, received: 3000, can: true });
          expect(await online(id)).toEqual(before);
          expect(bk.requests).toHaveLength(asked);
        });

        it("delivered: the cash part is recorded, no more", async () => {
          const id = await newOrder(2);
          await paidBkash(id, 2000);
          await edit(id, 2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          expect(refusedAs(await capture(id))).toEqual([409, "not_delivered"]);
          await parcel.deliver();
          expect(await cashRows()).toEqual([[id, 8080]]);
          expect((await api.get(`/admin/orders/${id}/cash-collected`, opts())).data.cash).toEqual({
            open: 8080,
            owed: 8080,
            record: { kind: "all", amount: 8080 },
            waiting: false,
            on_its_way: false,
            give_up: null,
          });
          expect((await capture(id)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10080 });
        });

        it("two staff at once: one open cash payment, one advance", async () => {
          const id = await newOrder(2);
          await paidBkash(id, 2000);
          const both = await Promise.all(
            [1, 2].map(() => send(`/admin/orders/${id}/advance`, { amount: 1000, open: 8080 })),
          );
          expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(await money(id)).toMatchObject({ owed: 7080, open: [7080], recorded: 3000 });
        });

        it("started and without an answer: 'Check', nothing opened and no advance until it is clear", async () => {
          const id = await newOrder(2);
          const answer = await startBkash(id, 2000);
          await pack(id, 2);
          const unsure = async () => {
            expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: null }]);
            expect(await advanceOf(id)).toMatchObject({ can: false });
            expect(refusedAs(await advance(id, 1000))).toEqual([409, "online_unsure"]);
          };
          await unsure();
          const refused = await capture(id);
          expect(refusedAs(refused)).toEqual([409, "not_delivered"]);
          expect(refused.data.message).not.toContain("Record an advance");
          await edit(id, 3);
          // Never a cash payment for the full amount while that money may still arrive.
          expect((await money(id)).open).not.toContain(15080);
          expect(await money(id)).toMatchObject({ owed: 15080, recorded: 0 });
          await unsure();
          expect(await audits(id)).toEqual([]);

          // Without another edit: the money that arrives opens the cash payment for the rest.
          await answer(true);
          expect(await money(id)).toMatchObject({
            owed: 13080,
            open: [13080],
            recorded: 2000,
            waiting: 0,
          });
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 13080 }]);
        });

        const markPaid = (id: string, collection: { id: string }) =>
          send(`/admin/payment-collections/${collection.id}/mark-as-paid`, { order_id: id });
        const left = async (id: string) =>
          (await payments(id)).payment_collections.filter((c) => c.status === "not_paid");

        it("delivered: Medusa's Mark as paid only for what is owed, with nothing else open", async () => {
          const id = await newOrder(2);
          const answer = await startBkash(id, 2000);
          await edit(id, 3);
          const old = (await left(id)).find((c) => Number(c.amount) === 15080)!;
          const parcel = await pack(id, 3);
          await parcel.ship();
          await parcel.deliver();
          // Not while the result is unknown.
          expect(refusedAs(await markPaid(id, old))).toEqual([409, "online_unsure"]);
          await answer(true);
          expect(refusedAs(await markPaid(id, old))).toEqual([409, "cash_changed"]);
          expect(await money(id)).toMatchObject({ owed: 13080, open: [13080], recorded: 2000 });
          expect((await capture(id, 13080)).status).toBe(200);
          expect(refusedAs(await markPaid(id, old))).toEqual([409, "cash_changed"]);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 15080, waiting: 0 });
        });

        it("an online payment given up: what is left of it is closed at the delivery, and logged", async () => {
          const id = await newOrder(2);
          await (
            await startBkash(id, 2000)
          )(false);
          const [old] = await left(id);
          expect(Number(old!.amount)).toBe(2000);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await heard("delivery.created", parcel.deliver);
          expect(await money(id)).toMatchObject({ owed: 10080, open: [10080], waiting: 0 });
          expect((await audits(id)).map((e) => e.after)).toEqual([
            { owed: 10080, open: 10080, cash_out: 10080, closed: [2000] },
          ]);
          const refused = await markPaid(id, old!);
          expect(refusedAs(refused)).toEqual([409, "cash_changed"]);
          expect(refused.data.message).toContain("use “Cash received” under");
          expect(refused.data.message).toContain("“ক্যাশ পেয়েছি”");
          expect((await capture(id)).status).toBe(200);
          expect(refusedAs(await markPaid(id, old!))).toEqual([409, "cash_changed"]);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10080 });
        });

        it("online money while the parcel is out: the courier's amount is recorded first", async () => {
          const id = await newOrder(2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await paidBkash(id, 2000);
          // The courier was told 10,080.
          expect(await money(id)).toMatchObject({ owed: 8080, open: [10080], recorded: 2000 });
          await edit(id, 3);
          expect(await money(id)).toMatchObject({ owed: 13080, open: [13080], waiting: 0 });
          await parcel.deliver();
          const cash = async () =>
            (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data.cash;
          expect(await cash()).toMatchObject({ record: { kind: "first", amount: 10080 } });
          expect((await capture(id, 13080)).status).toBe(409);
          expect((await collected(id, 10080)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 3000, recorded: 12080 });
        });

        it("the parcel's cash is settled, then an edit beside new online money: only what is owed opens", async () => {
          const id = await newOrder(2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await paidBkash(id, 10080);
          await heard("delivery.created", parcel.deliver);
          expect((await collected(id, 0)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [] });
          const answer = await startBkash(id, 1000);
          await edit(id, 3);
          expect(await money(id)).toMatchObject({ owed: 5000, open: [] });
          await answer(true);
          expect(await money(id)).toMatchObject({ owed: 4000, open: [4000], recorded: 11080 });
          // For the added product, which is not delivered yet (issue 2100).
          expect(refusedAs(await capture(id))).toEqual([409, "not_delivered"]);
          expect((await advance(id, 4000)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 15080 });
        });

        it("the same with a new parcel on its way: what that one collects stays open", async () => {
          const id = await newOrder(2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await paidBkash(id, 10080);
          await heard("delivery.created", parcel.deliver);
          expect((await collected(id, 0)).status).toBe(200);
          await edit(id, 3);
          expect(await money(id)).toMatchObject({ owed: 5000, open: [5000] });
          const second = await pack(id, 1);
          await second.ship();
          await getContainer()
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(
              `update fulfillment set metadata = metadata || '{"cod_amount": 5000}' where id = ?`,
              [second.id],
            );
          const answer = await startBkash(id, 1000);
          await edit(id, 4);
          await answer(true);
          expect(await money(id)).toMatchObject({ owed: 9000, open: [9000], recorded: 11080 });
          await paidBkash(id, 8000);
          expect(await money(id)).toMatchObject({ owed: 1000, open: [5000], recorded: 19080 });
        });

        it("a showroom order beside online money: only the rest is recorded", async () => {
          const id = await newOrder(2, SHOWROOM_PROVIDER, STORE_PICKUP);
          await paidBkash(id, 2000);
          expect(await money(id)).toMatchObject({ owed: 8000, open: [8000], recorded: 2000 });
          expect((await capture(id)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10000 });
        });

        it("a showroom order: Mark as paid with another amount names the showroom card's button", async () => {
          const id = await newOrder(2, SHOWROOM_PROVIDER, STORE_PICKUP);
          await (
            await startBkash(id, 2000)
          )(false);
          const refused = await markPaid(id, (await left(id))[0]!);
          expect(refusedAs(refused)).toEqual([409, "cash_changed"]);
          expect(refused.data.message).toContain("use “Payment received” under");
          expect(refused.data.message).toContain("“পেমেন্ট পেয়েছি”");
          expect(refused.data.message).not.toContain("Cash received");
          expect(await money(id)).toMatchObject({ owed: 10000, open: [10000], recorded: 0 });
        });

        it("a showroom payment that is more than what is owed: put right first, not recorded", async () => {
          const id = await newOrder(2, SHOWROOM_PROVIDER, STORE_PICKUP);
          await paidBkash(id, 2000);
          const open = await openPayment(id);
          await setPayment(
            open,
            `amount = 10080, raw_amount = '{"value": "10080", "precision": 20}'`,
          );
          expect(refusedAs(await capturing(open))).toEqual([409, "cash_changed"]);
          expect(await money(id)).toMatchObject({ owed: 8000, open: [8000], recorded: 2000 });
          expect((await capture(id)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10000 });
        });

        it("paid with another amount on bKash's page: 'Check', until somebody looked", async () => {
          const id = await newOrder(2);
          const answer = await startBkash(id, 2000);
          await pack(id, 2);
          bk.state.reportAmount = "1500.00";
          [...bk.state.payments.values()].at(-1)!.approved = true;
          const refused = { message: expect.stringContaining("not authorized") };
          await expect(answer(true)).rejects.toMatchObject(refused);
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: null }]);
          expect(refusedAs(await advance(id, 1000))).toEqual([409, "online_unsure"]);
        });

        it("cancelled on bKash's page: as if it was never started", async () => {
          const id = await newOrder(2);
          await (
            await startBkash(id, 2000)
          )(false);
          await pack(id, 2);
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 10080 }]);
          expect((await advance(id, 1000)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 9080, open: [9080], recorded: 1000 });
        });

        it("the cash payment cancelled and all paid online: no cash is opened again", async () => {
          const id = await newOrder(2);
          await getContainer()
            .resolve(Modules.PAYMENT)
            .cancelPayment(await openPayment(id));
          await paidBkash(id, 10080);
          const parcel = await pack(id, 2);
          await edit(id, 2);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10080 });
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 0 }]);
          expect(await advanceOf(id)).toMatchObject({ open: 0, can: false });
          expect(refusedAs(await advance(id, 1))).toEqual([409, "cash_changed"]);
          await parcel.ship();
          await parcel.deliver();
          expect(await cashRows()).toEqual([]);
        });

        it("the online payment refunded: it does not become cash to collect", async () => {
          const id = await newOrder(2);
          await paidBkash(id, 2000);
          await edit(id, 2);
          await pack(id, 2);
          const [payment] = await online(id);
          await post(`/admin/payments/${payment!.id as string}/refund`, { amount: 2000 });
          expect(await money(id)).toMatchObject({ owed: 8080, open: [8080] });
          await edit(id, 3);
          expect(await money(id)).toMatchObject({ owed: 13080, open: [13080] });
          // As after every refund while cash is due. The card and an advance agree with the label.
          expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: null }]);
          expect(await advanceOf(id)).toMatchObject({ refunded: true, can: false });
          expect(refusedAs(await advance(id, 1000))).toEqual([409, "online_refunded"]);
        });
      });

      it("edited while no payment was opened again: Mark as paid before packing is refused, an advance works", async () => {
        const id = await newOrder(1);
        await beginEdit(id, 2);
        await post(`/admin/order-edits/${id}/request`);
        // As an earlier release did: nothing opens the cash payment.
        await confirmOrderEditRequestWorkflow(getContainer()).run({
          input: { order_id: id, confirmed_by: "" },
        });
        const before = { owed: 10080, open: [], recorded: 0, waiting: 1 };
        expect(await money(id)).toEqual(before);
        const waiting = (await payments(id)).payment_collections.find(
          (c) => c.status === "not_paid",
        )!;
        const markPaid = () =>
          send(`/admin/payment-collections/${waiting.id}/mark-as-paid`, { order_id: id });
        expect(refusedAs(await markPaid())).toEqual([409, "not_delivered"]);
        expect(await money(id)).toEqual(before);

        expect(await advanceOf(id)).toMatchObject({ open: 10080, received: 0, can: true });
        expect((await advance(id, 3000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 7080, open: [7080], recorded: 3000, waiting: 0 });
        expect(refusedAs(await markPaid())).toEqual([409, "not_delivered"]);
      });

      it("an advance: the courier collects the rest, which is recorded after the delivery", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        expect(await advanceOf(id)).toEqual({
          open: 10080,
          refunded: false,
          received: 0,
          packed: true,
          delivered: false,
          can: true,
        });
        expect((await advance(id, 1000)).status).toBe(200);
        expect((await advance(id, 2000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 7080, open: [7080], recorded: 3000, waiting: 0 });
        expect(await advanceOf(id)).toMatchObject({ open: 7080, received: 3000 });
        expect((await parcelCash(id)).parcels[0]!.cod_amount).toBe(7080);
        const entries = await advances(id);
        expect(entries.map((e) => [e.before, e.after, e.actor_user_id])).toEqual(
          expect.arrayContaining([
            [{ owed: 10080 }, { advance: 1000, owed: 9080 }, owner.user.id],
            [{ owed: 9080 }, { advance: 2000, owed: 7080 }, owner.user.id],
          ]),
        );
        expect(entries).toHaveLength(2);

        await parcel.ship();
        expect((await parcelCash(id)).parcels[0]!.sent).toBe(7080);
        expect(await advanceOf(id)).toMatchObject({ received: 3000, delivered: false, can: false });
        await parcel.deliver();
        expect(await cashRows()).toEqual([[id, 7080]]);
        expect((await capture(id, 7080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
        // What came in at the delivery is not called an advance.
        expect(await advanceOf(id)).toMatchObject({ open: 0, received: 3000, delivered: true });
      });

      it("all of it paid in advance: the parcel collects nothing, and an edit after it asks for the rest", async () => {
        const id = await newOrder(1);
        const parcel = await pack(id, 1);
        expect((await advance(id)).status).toBe(200);
        expect((await parcelCash(id)).parcels[0]!.cod_amount).toBe(0);
        await parcel.ship();
        await parcel.deliver();
        await edit(id, 2);
        expect(await money(id)).toEqual({ owed: 5000, open: [5000], recorded: 5080, waiting: 0 });
        // The added product is not delivered yet.
        expect(refusedAs(await capture(id))).toEqual([409, "not_delivered"]);
        expect((await advance(id, 5000)).status).toBe(200);
        expect((await money(id)).recorded).toBe(10080);
      });

      it("a repeat, two staff at once, too much, or an amount that changed: recorded once at most", async () => {
        const id = await newOrder(1);
        const send1000 = () => send(`/admin/orders/${id}/advance`, { amount: 1000, open: 5080 });
        const both = await Promise.all([send1000(), send1000()]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(refusedAs(await send1000())).toEqual([409, "cash_changed"]);
        expect(refusedAs(await advance(id, 4081))).toEqual([409, "cash_changed"]);
        expect(await money(id)).toEqual({ owed: 4080, open: [4080], recorded: 1000, waiting: 0 });
        expect(await advances(id)).toHaveLength(1);
      });

      it("the parcel left, by courier or own rider, or is booked: refused with its amount", async () => {
        const amount = /with ৳\s?5,080 to collect.*নেওয়ার কথা ৳\s?5,080/s;
        const refused = async (id: string) => {
          expect(await advanceOf(id)).toMatchObject({ can: false });
          const res = await advance(id, 500);
          expect(refusedAs(res)).toEqual([409, "parcel_sent"]);
          expect((await money(id)).recorded).toBe(0);
          return res.data.message as string;
        };
        const left = await newOrder(1);
        await (await pack(left, 1)).ship();
        expect(await refused(left)).toMatch(amount);

        const own = await newOrder(1);
        await pack(own, 1);
        await booked(own, "pending", 5080);
        expect(await refused(own)).toMatch(amount);
        // The courier's booking is cancelled: the parcel is in the shop again.
        await booked(own, "cancelled", 5080);
        expect((await advance(own, 500)).status).toBe(200);

        // Our records do not say what it collects: no amount in the text.
        const old = await newOrder(1);
        await (await pack(old, 1)).ship();
        const { fulfillments } = await graph<{ fulfillments: { id: string }[] }>(
          ["fulfillments.id"],
          old,
        );
        await getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update fulfillment set metadata = '{}' where id = ?", [fulfillments[0]!.id]);
        await credit(old, 100);
        const text = await refused(old);
        expect(text).toContain("already sent or booked with a courier. If less");
        expect(text).toContain("কুরিয়ারে বুক করা হয়েছে। কম টাকা");
      });

      it("two parcels: delivering the one without cash does not open Medusa's button", async () => {
        const id = await newOrder(2);
        const first = await pack(id, 1);
        await first.ship();
        const second = await pack(id, 1);
        await second.ship();
        await second.deliver();
        expect(refusedAs(await capture(id))).toEqual([409, "not_delivered"]);
        await first.deliver();
        expect((await capture(id)).status).toBe(200);
      });

      it("cancelled after an advance: staff give it back and record the refund first, nothing by itself", async () => {
        const id = await newOrder(1);
        expect((await advance(id, 2000)).status).toBe(200);
        const refund = jest.spyOn(getContainer().resolve(Modules.PAYMENT), "refundPayment");
        const refused = await send(`/admin/orders/${id}/cancel`);
        expect(refusedAs(refused)).toEqual([409, "order_has_captured_money"]);
        expect(refund).not.toHaveBeenCalled();
        const paid = (await payments(id)).payment_collections
          .flatMap((c) => c.payments)
          .find((p) => p.captures.length)!;
        await post(`/admin/payments/${paid.id}/refund`, { amount: 2000 });
        expect(refund).toHaveBeenCalledTimes(1);
        await post(`/admin/orders/${id}/cancel`);
        expect(refund).toHaveBeenCalledTimes(1);
        expect((await graph<{ status: string }>(["status"], id)).status).toBe("canceled");
        expect(refusedAs(await advance(id, 100))).toEqual([409, "cash_changed"]);
      });

      it("a showroom order: Medusa's capture works before it is handed over, and there is no advance", async () => {
        const id = await newOrder(1, SHOWROOM_PROVIDER, STORE_PICKUP);
        expect(await advanceOf(id)).toBeNull();
        expect(refusedAs(await advance(id, 100))).toEqual([409, "cash_changed"]);
        expect((await capture(id)).status).toBe(200);
        expect((await money(id)).recorded).toBe(5000);
      });

      it("an advance: only with payments.mark_paid, seen with orders.view, and a whole amount", async () => {
        const id = await newOrder(1);
        const manager = await staffUser(getContainer(), "order_manager");
        expect((await advance(id, 100, manager)).status).toBe(403);
        expect(
          (await api.get(`/admin/orders/${id}/advance`, { headers: manager.headers })).data.advance,
        ).toMatchObject({ open: 5080 });
        for (const body of [
          {},
          { amount: 100 },
          { amount: 0, open: 5080 },
          { amount: -1, open: 5080 },
          { amount: 10.5, open: 5080 },
          { amount: "100", open: 5080 },
          { amount: 100, open: 5080, note: "x" },
        ]) {
          expect((await send(`/admin/orders/${id}/advance`, body)).status).toBe(400);
        }
        expect(refusedAs(await advance("order_unknown", 100))).toEqual([409, "cash_changed"]);
        const accounts = await staffUser(getContainer(), "accounts");
        expect((await advance(id, 100, accounts)).status).toBe(200);
        expect((await money(id)).recorded).toBe(100);
      });

      it("the runbook's query lists orders marked as paid before the delivery, not an advance", async () => {
        const doc = readFileSync(
          join(__dirname, "../../../../docs/architecture/cod-open-payment.md"),
          "utf8",
        );
        const query = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)]
          .map((q) => q[1]!)
          .find((q) => q.includes("payment.advance_received"))!;
        const listed = async () => {
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const { rows } = (await pg.raw(query)) as { rows: Record<string, unknown>[] };
          return rows.map((r) => [Number(r.recorded_early), Number(r.refunded), !!r.delivered_at]);
        };
        const module = getContainer().resolve(Modules.PAYMENT);
        // Medusa's own button, before the release.
        const early = await newOrder(1);
        await module.capturePayment({ payment_id: await openPayment(early) });
        // Not listed: an advance, cash after the delivery, a showroom order.
        expect((await advance(await newOrder(1), 700)).status).toBe(200);
        const later = await newOrder(1);
        await (await pack(later, 1)).deliver();
        expect((await capture(later)).status).toBe(200);
        const showroom = await newOrder(1, SHOWROOM_PROVIDER, STORE_PICKUP);
        expect((await capture(showroom)).status).toBe(200);
        expect(await listed()).toEqual([[5080, 0, false]]);
        await (await pack(early, 1)).deliver();
        expect(await listed()).toEqual([[5080, 0, true]]);
      });
    });
  },
});
