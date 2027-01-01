import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createOrderPaymentCollectionWorkflow,
  createPromotionsWorkflow,
} from "@medusajs/medusa/core-flows";
import { COD_PROVIDER } from "../../src/lib/seed-store";
import { cashOrderShop } from "../helpers/cod-open-payment";

jest.setTimeout(300 * 1000);

// One correct open cash payment after an order edit, a return or a credit line (issue 1845).
// Exchanges and claims.
// The orders and their money: helpers/cod-open-payment.ts.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the open payment of a cash order", () => {
      const shop = cashOrderShop({ api, getContainer });
      const {
        post,
        graph,
        newOrder,
        itemOf,
        money,
        advance,
        capture,
        edit,
        pack,
        beginReturn,
        receive,
        audits,
        collected,
        cashRows,
        credit,
        next,
        exchange,
        packLine,
        cashOf,
        paidOrder,
        shipLine,
        advanceOf,
        refusedAs,
      } = shop;

      it("an exchange and a claim", async () => {
        for (const kind of ["exchange", "claim"] as const) {
          const id = await newOrder(2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await parcel.deliver();
          const change = (
            await post(`/admin/${kind}s`, {
              order_id: id,
              ...(kind === "claim" && { type: "refund" }),
            })
          )[kind].id as string;
          const items = [{ id: await itemOf(id), quantity: 1 }];
          await post(`/admin/${kind}s/${change}/inbound/items`, { items });
          if (kind === "claim") await post(`/admin/claims/${change}/claim-items`, { items });
          const { items: lines } = await graph<{ items: { variant_id: string }[] }>(
            ["items.variant_id"],
            id,
          );
          if (kind === "exchange") {
            await post(`/admin/exchanges/${change}/outbound/items`, {
              items: [{ variant_id: lines[0]!.variant_id, quantity: 2 }],
            });
          }
          await post(`/admin/${kind}s/${change}/request`);
          const after = await money(id);
          // The unit that comes back is not owed any more, but the courier collects the old total.
          expect([kind, after.open, after.waiting]).toEqual([
            kind,
            [Math.max(after.owed - 5000, 10080)],
            0,
          ]);
          await post(`/admin/${kind}s/${change}/cancel`);
          expect([kind, (await money(id)).open]).toEqual([kind, [10080]]);
        }
      });

      it.each([
        ["before", 5000, [], 0],
        ["before", 7000, [2000], 2000],
        ["before", 3000, [], 0],
        ["after", 5000, [], 0],
        ["after", 7000, [2000], 2000],
        ["after", 3000, [], 0],
      ] as const)(
        "an exchange on an order paid %s its first parcel, new price %s: open %j, the parcel collects %s",
        async (when, price, open, cash) => {
          const id = await paidOrder(when, 1);
          const x = await exchange(id, 1, price);
          const recorded = 5080;
          expect(await money(id)).toEqual({ owed: price, open, recorded, waiting: 0 });
          const parcel = await packLine(id, x.added, 1);
          expect(await cashOf(id, parcel)).toBe(cash);
          await receive(x.back);
          expect(await money(id)).toEqual({ owed: price - 5000, open, recorded, waiting: 0 });
          expect(await cashOf(id, parcel)).toBe(cash);
        },
      );

      it.each([
        ["before", false],
        ["before", true],
        ["after", false],
        ["after", true],
      ] as const)(
        "a dearer replacement, paid %s the first parcel, packed %s: nothing to record until it is delivered (#2100)",
        async (when, packed) => {
          const id = await paidOrder(when, 1);
          const x = await exchange(id, 1, 7000);
          if (packed) await packLine(id, x.added, 1);
          expect(await next(id)).toMatchObject({
            open: 2000,
            record: { kind: "ahead", amount: 2000 },
            on_its_way: false,
          });
          for (const refused of [
            await capture(id),
            await capture(id, 2000),
            await capture(id, 500),
            await collected(id, 2000),
          ]) {
            expect(refusedAs(refused)).toEqual([409, "not_delivered"]);
            expect(refused.data.message).toContain("the parcel this money is for");
          }
          const list = await post("/admin/cod-cash", { orders: [{ order_id: id, amount: 2000 }] });
          expect(list.results[0].result).toBe("nothing_open");
          expect(await cashRows()).toEqual([]);
          expect(await money(id)).toMatchObject({ open: [2000], recorded: 5080 });
        },
      );

      it("a dearer replacement paid before it leaves: an advance, and the parcel collects nothing (#2100)", async () => {
        for (const when of ["before", "after"] as const) {
          const id = await paidOrder(when, 1);
          const x = await exchange(id, 1, 7000);
          expect(await advanceOf(id)).toMatchObject({
            open: 2000,
            received: when === "before" ? 5080 : 0,
            can: true,
            packed: false, // the first parcel is delivered: its label does not matter any more
          });
          expect((await advance(id, 2000)).status).toBe(200);
          expect(await money(id)).toMatchObject({ open: [], recorded: 7080 });
          expect(await advanceOf(id)).toMatchObject({ open: 0, can: false });
          const parcel = await packLine(id, x.added, 1);
          expect(await cashOf(id, parcel)).toBe(0);
        }
      });

      it.each([
        ["before", "sent by hand"],
        ["after", "sent by hand"],
        ["before", "booked"],
        ["after", "booked"],
      ] as const)(
        "a dearer replacement, first parcel paid %s, the customer pays when it is %s: staff read what to do (#2100)",
        async (when, how) => {
          const id = await paidOrder(when, 1);
          const x = await exchange(id, 1, 7000);
          const parcel = await packLine(id, x.added, 1);
          if (how === "booked") {
            // As the connector saves it; nothing is marked as sent yet.
            const booking = {
              courier: "test",
              consignment_id: "C2",
              tracking_number: "TRACK-002", // as in shipLine
              status: "packed",
            };
            await getContainer()
              .resolve(Modules.FULFILLMENT)
              .updateFulfillment(parcel, {
                metadata: { cod_amount: 2000, courier_booking: booking },
              });
          } else {
            await shipLine(id, parcel, x.added);
          }
          // The page and the refusal say the same: no advance any more.
          expect(await advanceOf(id)).toMatchObject({ open: 2000, can: false });
          expect(await next(id)).toMatchObject({ record: { kind: "ahead" }, on_its_way: true });
          for (const refused of [
            await advance(id, 2000),
            await capture(id, 2000),
            await collected(id, 2000),
          ]) {
            expect(refused.status).toBe(409);
            expect(refused.data.message).toContain(
              "call the courier or the person who delivers it",
            );
            expect(refused.data.message).not.toContain("5,080");
          }
          expect(await money(id)).toMatchObject({ open: [2000], recorded: 5080 });
          if (how === "booked") await shipLine(id, parcel, x.added);
          await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
          expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 2000 } });
          expect((await capture(id, 2000)).status).toBe(200);
          expect(await money(id)).toMatchObject({ open: [], recorded: 7080 });
        },
      );

      it("the first parcel's cash is still to be recorded: only that, and no advance yet (#2100)", async () => {
        const id = await newOrder(1);
        const first = await pack(id, 1);
        await first.ship();
        await first.deliver();
        await exchange(id, 1, 7000);
        expect(await next(id)).toMatchObject({ record: { kind: "first", amount: 5080 } });
        expect((await capture(id, 7080)).status).toBe(409);
        expect((await advance(id, 2000)).status).toBe(409);
        expect((await collected(id, 5080)).status).toBe(200);
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 2000 } });
        expect((await advance(id, 2000)).status).toBe(200);
      });

      it("a claim with a dearer replacement: the same (#2100)", async () => {
        const id = await paidOrder("after", 1);
        const { items: lines } = await graph<{ items: { id: string; variant_id: string }[] }>(
          ["items.id", "items.variant_id"],
          id,
        );
        const claim = (await post("/admin/claims", { order_id: id, type: "replace" })).claim.id;
        const items = [{ id: lines[0]!.id, quantity: 1 }];
        await post(`/admin/claims/${claim}/claim-items`, { items });
        await post(`/admin/claims/${claim}/inbound/items`, { items });
        await post(`/admin/claims/${claim}/outbound/items`, {
          items: [{ variant_id: lines[0]!.variant_id, quantity: 1, unit_price: 7000 }],
        });
        await post(`/admin/claims/${claim}/request`);
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 2000 } });
        expect(refusedAs(await collected(id, 2000))).toEqual([409, "not_delivered"]);
        expect((await money(id)).recorded).toBe(5080);
      });

      it("an exchange of two, one comes back damaged first: the difference stays the same (#2100)", async () => {
        const id = await paidOrder("before", 2);
        const x = await exchange(id, 2, 7000);
        const parcel = await packLine(id, x.added, 2);
        const same = { open: [4000], recorded: 10080, waiting: 0 };
        expect(await money(id)).toEqual({ owed: 14000, ...same });
        const items = [{ id: x.back.items[0]!.id, quantity: 1 }];
        const base = `/admin/returns/${x.back.id}`;
        for (const [step, owed] of [
          ["dismiss-items", 9000],
          ["receive-items", 4000],
        ] as const) {
          await post(`${base}/receive`);
          await post(`${base}/${step}`, { items });
          await post(`${base}/receive/confirm`);
          expect(await money(id)).toEqual({ owed, ...same });
          expect(await cashOf(id, parcel)).toBe(4000);
        }
      });

      it.each([
        ["before", "cancelled in the shop"],
        ["after", "cancelled in the shop"],
        ["before", "coming back"],
        ["after", "coming back"],
      ] as const)(
        "a dearer replacement, first parcel paid %s, booked and then %s: nothing to record (#2100)",
        async (when, what) => {
          const id = await paidOrder(when, 1);
          const x = await exchange(id, 1, 7000);
          const parcel = await packLine(id, x.added, 1);
          const booking = (status: string) =>
            getContainer()
              .resolve(Modules.FULFILLMENT)
              .updateFulfillment(parcel, {
                metadata: {
                  cod_amount: 2000,
                  courier_booking: {
                    courier: "test",
                    consignment_id: "C2",
                    tracking_number: "TRACK-002", // as in shipLine
                    status,
                  },
                },
              });
          await booking("packed");
          if (what === "coming back") await shipLine(id, parcel, x.added);
          await booking(what === "coming back" ? "returning" : "cancelled");
          expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 2000 } });
          for (const refused of [await collected(id, 2000), await capture(id, 2000)]) {
            expect(refusedAs(refused)).toEqual([409, "not_delivered"]);
          }
          expect(await money(id)).toMatchObject({ open: [2000], recorded: 5080 });
        },
      );

      it.each([
        ["returning", "returning", true, "check"],
        ["cancelled after it left", "cancelled", true, "check"],
        ["cancelled in the shop", "cancelled", false, "nothing_open"],
      ] as const)(
        "a replacement that costs as much as the first parcel brought, %s: the cash list cannot record it (#2100)",
        async (_, status, shipped, result) => {
          // 5,080 recorded, and 5,080 more for the replacement.
          const id = await paidOrder("after", 1);
          const x = await exchange(id, 1, 10080);
          const parcel = await packLine(id, x.added, 1);
          if (shipped) await shipLine(id, parcel, x.added);
          await getContainer()
            .resolve(Modules.FULFILLMENT)
            .updateFulfillment(parcel, {
              metadata: {
                cod_amount: 5080,
                courier_booking: { courier: "test", consignment_id: "C2", status },
              },
            });
          expect(await cashRows()).toEqual(shipped ? [[id, null]] : []);
          const list = await post("/admin/cod-cash", { orders: [{ order_id: id, amount: 5080 }] });
          expect(list.results[0].result).toBe(result);
          expect(await money(id)).toMatchObject({ open: [5080], recorded: 5080 });
        },
      );

      it("a second dearer exchange, after a replacement whose amount was not certain (#2100)", async () => {
        const id = await paidOrder("after", 1);
        const x = await exchange(id, 1, 7000);
        const parcel = await packLine(id, x.added, 1);
        await shipLine(id, parcel, x.added); // the label says "Check": no amount is saved
        await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
        expect((await collected(id, 2000)).status).toBe(200);
        await receive(x.back);
        await exchange(id, 1, 9000, 0, x.added);
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 2000 } });
        expect(refusedAs(await collected(id, 2000))).toEqual([409, "not_delivered"]);
        expect((await advance(id, 2000)).status).toBe(200);
        expect(await money(id)).toMatchObject({ open: [], recorded: 9080 });
      });

      it("a credit line before the replacement leaves: the open amount goes down, still nothing to record (#2100)", async () => {
        for (const when of ["before", "after"] as const) {
          const id = await paidOrder(when, 1);
          await exchange(id, 1, 7000);
          await credit(id, 500);
          expect(await next(id)).toMatchObject({
            open: 1500,
            record: { kind: "ahead", amount: 1500 },
            waiting: false,
          });
          for (const amount of [1500, 2000]) {
            expect(refusedAs(await collected(id, amount))).toEqual([409, "not_delivered"]);
          }
        }
      });

      it("a parcel without cash is delivered first: no button, and the refusal says why (#2100)", async () => {
        const id = await newOrder(2);
        const first = await pack(id, 1);
        const second = await pack(id, 1);
        await second.ship();
        await second.deliver();
        expect(await next(id)).toMatchObject({ record: { kind: "ahead" }, on_its_way: false });
        const early = await collected(id, 10080);
        expect(refusedAs(early)).toEqual([409, "not_delivered"]);
        expect(early.data.message).toContain("use “Record an advance”");
        await first.ship();
        expect(await next(id)).toMatchObject({ record: { kind: "ahead" }, on_its_way: true });
        const onItsWay = await collected(id, 10080);
        expect(refusedAs(onItsWay)).toEqual([409, "not_delivered"]);
        expect(onItsWay.data.message).toContain("already sent or booked");
        expect(onItsWay.data.message).not.toContain("Load this page again");
        await first.deliver();
        expect((await collected(id, 10080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });

      it("a plain return of the same product line does not lower what the replacement costs (#2100)", async () => {
        const id = await paidOrder("before", 2);
        await exchange(id, 1, 7000);
        const r = await beginReturn(id, 1);
        await post(`/admin/returns/${r.id}/request`);
        expect(await money(id)).toMatchObject({ owed: 7000, open: [2000] });
      });

      it("an exchange that is cancelled, and a claim: only what the customer really owes", async () => {
        const id = await paidOrder("before", 1);
        const x = await exchange(id, 1, 7000);
        await post(`/admin/exchanges/${x.change}/cancel`);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 5080, waiting: 0 });

        const other = await paidOrder("before", 1);
        const { items: lines } = await graph<{ items: { id: string; variant_id: string }[] }>(
          ["items.id", "items.variant_id"],
          other,
        );
        const claim = (await post("/admin/claims", { order_id: other, type: "replace" })).claim.id;
        const items = [{ id: lines[0]!.id, quantity: 1 }];
        await post(`/admin/claims/${claim}/claim-items`, { items });
        await post(`/admin/claims/${claim}/inbound/items`, { items });
        await post(`/admin/claims/${claim}/outbound/items`, {
          items: [{ variant_id: lines[0]!.variant_id, quantity: 1, unit_price: 5000 }],
        });
        await post(`/admin/claims/${claim}/request`);
        expect(await money(other)).toEqual({ owed: 5000, open: [], recorded: 5080, waiting: 0 });
      });

      it("an exchange before the first parcel's cash is recorded: the replacement never collects it again", async () => {
        for (const [price, open, cash] of [
          [3000, 5080, null],
          [5000, 5080, 0], // the first parcel has all of it
          [7000, 7080, null],
        ] as const) {
          const id = await newOrder(1);
          const first = await pack(id, 1);
          await first.ship();
          await first.deliver();
          const x = await exchange(id, 1, price);
          expect(await money(id)).toMatchObject({ open: [open], recorded: 0, waiting: 0 });
          const parcel = await packLine(id, x.added, 1);
          expect([price, await cashOf(id, parcel)]).toEqual([price, cash]);
        }
      });

      it("the delivery charge of an exchange: the new parcel collects it, then the cash list shows it", async () => {
        for (const when of ["before", "after"] as const) {
          const id = await paidOrder(when, 1);
          const x = await exchange(id, 1, 5000, 80);
          expect(await money(id)).toMatchObject({ open: [80], waiting: 0 });
          const parcel = await packLine(id, x.added, 1);
          expect([when, await cashOf(id, parcel)]).toEqual([when, 80]);
          const base = `/admin/orders/${id}/fulfillments/${parcel}`;
          await post(`${base}/shipments`, {
            items: [{ id: x.added, quantity: 1 }],
            labels: [{ tracking_number: "TRACK-002", tracking_url: "", label_url: "" }],
            additional_data: { courier: "Pathao" },
          });
          await post(`${base}/mark-as-delivered`);
          expect(await cashRows()).toEqual([[id, when === "before" ? 80 : null]]);
          expect((await capture(id, 80)).status).toBe(200);
          expect(await cashRows()).toEqual([]);
        }
      });

      it("an exchange of two whose goods arrive in parts, one damaged: the amount never moves", async () => {
        const id = await paidOrder("before", 2);
        const x = await exchange(id, 2, 6000);
        const parcel = await packLine(id, x.added, 2);
        const same = { open: [2000], recorded: 10080, waiting: 0 };
        expect(await money(id)).toEqual({ owed: 12000, ...same });
        const one = [{ id: x.back.items[0]!.id, quantity: 1 }];
        const base = `/admin/returns/${x.back.id}`;
        await post(`${base}/receive`);
        await post(`${base}/receive-items`, { items: one });
        await post(`${base}/receive/confirm`);
        expect(await money(id)).toEqual({ owed: 7000, ...same });
        expect(await cashOf(id, parcel)).toBe(2000);
        await post(`${base}/receive`);
        await post(`${base}/dismiss-items`, { items: one });
        await post(`${base}/receive/confirm`);
        expect(await money(id)).toEqual({ owed: 2000, ...same });
        expect(await cashOf(id, parcel)).toBe(2000);
      });

      const tenPercentOff = async () => {
        await createPromotionsWorkflow(getContainer()).run({
          input: {
            promotionsData: [
              {
                code: "TEST10",
                type: "standard",
                status: "active",
                is_automatic: true,
                application_method: {
                  type: "percentage",
                  target_type: "items",
                  allocation: "across",
                  value: 10,
                  currency_code: "bdt",
                },
              },
            ],
          },
        });
      };

      it("an exchange of a discounted product: what the customer paid for it is given back", async () => {
        await tenPercentOff();
        const id = await newOrder(2);
        expect(await money(id)).toMatchObject({ owed: 9080 });
        expect((await advance(id)).status).toBe(200);
        const parcel = await pack(id, 2);
        await parcel.ship();
        await parcel.deliver();
        const x = await exchange(id, 1, 5500);
        expect(await money(id)).toMatchObject({ open: [1000] });
        // The other unit too, while the first one is still on its way.
        const y = await exchange(id, 1, 5500);
        expect(await money(id)).toMatchObject({ open: [2000], waiting: 0 });
        await receive(x.back);
        expect(await money(id)).toMatchObject({ owed: 6500, open: [2000], waiting: 0 });
        await receive(y.back);
        expect(await money(id)).toMatchObject({ owed: 2000, open: [2000], waiting: 0 });
      });

      it("an exchange after an exchange that is done, with a discount: only the new difference", async () => {
        await tenPercentOff();
        const id = await paidOrder("before", 2);
        const x = await exchange(id, 1, 5500);
        await receive(x.back);
        expect(await money(id)).toMatchObject({ owed: 1000, open: [1000], waiting: 0 });
        const y = await exchange(id, 1, 4500);
        expect(await money(id)).toMatchObject({ open: [1000], waiting: 0 });
        await receive(y.back);
        expect(await money(id)).toMatchObject({ owed: 1000, open: [1000], waiting: 0 });
      });

      it("a replacement that already left to collect 5,000 keeps that amount", async () => {
        const id = await paidOrder("before", 1);
        const x = await exchange(id, 1, 5000);
        const parcel = await packLine(id, x.added, 1);
        // As before this rule: 5,000 open, and on the label.
        const module = getContainer().resolve(Modules.PAYMENT);
        const { result } = await createOrderPaymentCollectionWorkflow(getContainer()).run({
          input: { order_id: id, amount: 5000 },
        });
        const session = await module.createPaymentSession(result[0]!.id, {
          provider_id: COD_PROVIDER,
          amount: 5000,
          currency_code: "bdt",
          data: {},
        });
        await module.authorizePaymentSession(session.id, {});
        await getContainer()
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(parcel, { shipped_at: new Date(), metadata: { cod_amount: 5000 } });
        await receive(x.back);
        expect(await money(id)).toEqual({ owed: 0, open: [5000], recorded: 5080, waiting: 0 });
        expect(await cashOf(id, parcel)).toBeNull();
      });

      it("an order paid online is left to staff, as before", async () => {
        const id = await newOrder(1);
        await advance(id);
        await getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update payment set provider_id = 'pp_test_online'");
        await edit(id, 2);
        expect(await money(id)).toEqual({ owed: 5000, open: [], recorded: 5080, waiting: 1 });
        expect(await audits(id)).toEqual([]);
      });
    });
  },
});
