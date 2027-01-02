import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { cashOrderShop } from "../helpers/cod-open-payment";

jest.setTimeout(300 * 1000);

// Paid or not, as staff and the customer see it (issue 2522): what is recorded against the order's
// total, not how many payment collections it took. Orders here are n × 5,000 + 80 delivery taka.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("an order is paid when its money is in", () => {
      const shop = cashOrderShop({ api, getContainer });
      const { opts, post, graph, newOrder, money, payments, advance, capture, edit, pack } = shop;
      const { collected, bringBack, credit, exchange, besideBkash } = shop;

      const PAID = { queue: "paid", csv: "yes", page: "captured", list: "captured" };
      const OWES = {
        queue: "no",
        csv: "no",
        page: "partially_captured",
        list: "partially_captured",
      };
      const tooMuch = (extra: number) => ({
        queue: "too much",
        csv: `too much: ${extra}`,
        too_much: extra,
      });

      /** What every screen that says "paid" reads. */
      const shown = async (id: string) => {
        const get = async (path: string) => (await api.get(path, opts())).data;
        const row = (await get("/admin/order-queue?limit=200")).orders.find(
          (o: { id: string }) => o.id === id,
        );
        const { order } = await get(`/admin/orders/${id}?fields=id,display_id`);
        const listed = (await get("/admin/orders?fields=id&limit=100")).orders.find(
          (o: { id: string }) => o.id === id,
        );
        expect(listed.paid_too_much).toBe(order.paid_too_much);
        expect(row.paid_too_much).toBe(order.paid_too_much ?? 0);
        const csv = (await get("/admin/order-queue/export")) as string;
        const [head, ...lines] = csv.split("\r\n").map((l) => l.split(","));
        const line = lines.find((l) => l[0] === String(order.display_id))!;
        return {
          queue: row.paid_too_much ? "too much" : row.paid ? "paid" : "no",
          csv: line.at(head!.indexOf("Paid") - head!.length),
          page: order.payment_status,
          list: listed.payment_status,
          ...(order.paid_too_much && { too_much: order.paid_too_much }),
        };
      };
      const deliver = async (id: string, quantity: number) => {
        const parcel = await pack(id, quantity);
        await parcel.ship();
        await parcel.deliver();
      };
      /** Nothing was captured, refunded or cancelled by looking. */
      const unchanged = async (id: string, look: () => Promise<unknown>) => {
        const before = await payments(id);
        await look();
        expect(await payments(id)).toEqual(before);
      };

      it("an advance, an added product, then all the cash: paid on every screen", async () => {
        const id = await newOrder(1);
        expect((await shown(id)).queue).toBe("no");
        expect((await advance(id, 1000)).status).toBe(200);
        expect(await shown(id)).toEqual(OWES);
        const { items } = await graph<{ items: { variant_id: string }[] }>(
          ["items.variant_id"],
          id,
        );
        await post("/admin/order-edits", { order_id: id });
        await post(`/admin/order-edits/${id}/items`, {
          items: [{ variant_id: items[0]!.variant_id, quantity: 1 }],
        });
        await post(`/admin/order-edits/${id}/confirm`);
        expect(await money(id)).toMatchObject({ owed: 9080, open: [9080], recorded: 1000 });
        expect(await shown(id)).toEqual(OWES);
        const lines = await graph<{ items: { id: string }[] }>(["items.id"], id);
        await post(`/admin/orders/${id}/fulfillments`, {
          items: lines.items.map((i) => ({ id: i.id, quantity: 1 })),
        });
        const { fulfillments } = await graph<{ fulfillments: { id: string }[] }>(
          ["fulfillments.id"],
          id,
        );
        await post(`/admin/orders/${id}/fulfillments/${fulfillments[0]!.id}/mark-as-delivered`);
        expect(await shown(id)).toEqual(OWES);
        expect((await capture(id)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 10080 });
        await unchanged(id, async () => expect(await shown(id)).toEqual(PAID));
      });

      /** Delivers what is packed in `quantity` units and records the cash that is asked for. */
      const sell = async (id: string, quantity: number) => {
        await deliver(id, quantity);
        const { cash } = (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data;
        expect((await collected(id, cash.record.amount)).status).toBe(200);
      };

      it("two parcels: part paid until the cash of both is in", async () => {
        const id = await newOrder(2);
        expect((await advance(id, 1000)).status).toBe(200);
        // The product is added when the first parcel is on its way: that one collects 9,080.
        const first = await pack(id, 2);
        await first.ship();
        await edit(id, 3);
        await first.deliver();
        expect((await collected(id, 9080)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 5000, recorded: 10080 });
        expect(await shown(id)).toEqual(OWES);
        await sell(id, 1);
        expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: 15080 });
        expect(await shown(id)).toEqual(PAID);
      });

      it("the added piece is taken off again: paid with the first total", async () => {
        const id = await newOrder(1);
        expect((await advance(id, 1000)).status).toBe(200);
        await edit(id, 2);
        await edit(id, 1);
        expect(await money(id)).toMatchObject({ owed: 4080, recorded: 1000 });
        expect(await shown(id)).toEqual(OWES);
        await sell(id, 1);
        expect(await money(id)).toMatchObject({ owed: 0, recorded: 5080 });
        expect(await shown(id)).toEqual(PAID);
      });

      it("a part of the advance is refunded: what is left to pay still counts", async () => {
        const id = await newOrder(2);
        expect((await advance(id, 1000)).status).toBe(200);
        const paid = (await payments(id)).payment_collections
          .flatMap((c) => c.payments)
          .find((p) => p.captures.length)!;
        await post(`/admin/payments/${paid.id}/refund`, { amount: 400 });
        expect((await money(id)).owed).toBeGreaterThan(0);
        expect(await shown(id)).toMatchObject({ queue: "no", csv: "no" });
      });

      it("the total goes down below the advance: paid too much, never plain paid", async () => {
        // A part, and all of it, was paid in advance: Medusa says "partially captured" or "captured".
        for (const [amount, extra] of [
          [6000, 920],
          [10080, 5000],
        ] as const) {
          const id = await newOrder(2);
          expect((await advance(id, amount)).status).toBe(200);
          await edit(id, 1);
          expect(await money(id)).toMatchObject({ owed: -extra, recorded: amount });
          await unchanged(id, async () => expect(await shown(id)).toMatchObject(tooMuch(extra)));
        }
      });

      it("the total goes down to just the advance, or a credit takes the rest: paid", async () => {
        const id = await newOrder(2);
        expect((await advance(id, 5080)).status).toBe(200);
        await edit(id, 1);
        expect(await money(id)).toMatchObject({ owed: 0, open: [] });
        expect(await shown(id)).toEqual(PAID);

        const other = await newOrder(1);
        expect((await advance(other, 5000)).status).toBe(200);
        await credit(other, 80);
        expect(await money(other)).toMatchObject({ owed: 0 });
        expect(await shown(other)).toEqual(PAID);
      });

      it("a product comes back after the payment: paid too much, until it is given back", async () => {
        const id = await newOrder(1);
        expect((await advance(id, 1000)).status).toBe(200);
        await edit(id, 2);
        await sell(id, 2);
        expect(await shown(id)).toEqual(PAID);
        await bringBack(id, 1);
        expect(await money(id)).toMatchObject({ owed: -5000 });
        expect(await shown(id)).toMatchObject(tooMuch(5000));
        const cash = (await payments(id)).payment_collections
          .flatMap((c) => c.payments)
          .find((p) => Number(p.captures[0]?.amount) === 9080)!;
        await post(`/admin/payments/${cash.id}/refund`, { amount: 5000 });
        expect(await money(id)).toMatchObject({ owed: 0 });
        expect(await shown(id)).toMatchObject({ queue: "paid", csv: "yes" });
      });

      it("an exchange for the same price on a paid order: paid before and after it arrives", async () => {
        const id = await newOrder(1);
        expect((await advance(id, 1000)).status).toBe(200);
        await edit(id, 2);
        await sell(id, 2);
        const { back } = await exchange(id, 1, 5000);
        // Medusa counts the new product at once and takes the old one off when it is here.
        expect((await money(id)).owed).toBe(5000);
        expect(await shown(id)).toMatchObject({ queue: "paid", csv: "yes" });
        await shop.receive(back);
        expect((await money(id)).owed).toBe(0);
        expect(await shown(id)).toMatchObject({ queue: "paid", csv: "yes" });
      });

      it("the courier still has the cash and a piece is to come back: not paid", async () => {
        const waiting = async () => {
          const id = await newOrder(2);
          expect((await advance(id, 5080)).status).toBe(200);
          await deliver(id, 2);
          expect(await money(id)).toMatchObject({ owed: 5000, open: [5000] });
          expect(await shown(id)).toEqual(OWES);
          return id;
        };
        const claimed = await waiting();
        const line = (await graph<{ items: { id: string }[] }>(["items.id"], claimed)).items[0]!.id;
        const { claim } = await post("/admin/claims", { order_id: claimed, type: "refund" });
        const items = [{ id: line, quantity: 1 }];
        await post(`/admin/claims/${claim.id}/claim-items`, { items });
        await post(`/admin/claims/${claim.id}/inbound/items`, { items });
        await post(`/admin/claims/${claim.id}/request`);
        expect(await shown(claimed)).toEqual(OWES);

        const exchanged = await waiting();
        await exchange(exchanged, 1, 0);
        expect(await shown(exchanged)).toEqual(OWES);
      });

      /** Staff refund this much of the payment that has it, or all of every payment. */
      const refund = async (id: string, part?: number) => {
        const { payment_collections } = await payments(id);
        const all = payment_collections
          .flatMap((c) => c.payments)
          .map((p) => ({ id: p.id, got: p.captures.reduce((sum, c) => sum + Number(c.amount), 0) }))
          .filter((p) => p.got > 0);
        const from = part ? [{ ...all.sort((a, b) => b.got - a.got)[0]!, got: part }] : all;
        for (const p of from) await post(`/admin/payments/${p.id}/refund`, { amount: p.got });
      };
      const NO_MONEY = { queue: "no", csv: "no", page: "refunded" };

      it("only the extra of an advance is refunded: paid, although Medusa says refunded", async () => {
        const id = await newOrder(2);
        expect((await advance(id, 6000)).status).toBe(200);
        await edit(id, 1);
        await refund(id, 920);
        expect(await money(id)).toMatchObject({ owed: 0 });
        expect(await shown(id)).toMatchObject({ queue: "paid", csv: "yes", page: "refunded" });
      });

      it("a little is given back on a paid order, without a return: paid, and not too much", async () => {
        const id = await newOrder(1);
        await sell(id, 1);
        expect(await shown(id)).toEqual(PAID);
        await refund(id, 100);
        expect(await money(id)).toMatchObject({ owed: 0 });
        const PART = { page: "partially_refunded", list: "partially_refunded" };
        expect(await shown(id)).toEqual({ ...PAID, ...PART });
      });

      it("all of it refunded: never paid, also when goods came back", async () => {
        const unsent = await newOrder(1);
        expect((await advance(unsent)).status).toBe(200);
        await refund(unsent);
        expect(await shown(unsent)).toMatchObject(NO_MONEY);
        await post(`/admin/orders/${unsent}/cancel`);
        expect(await shown(unsent)).toMatchObject({ queue: "no", csv: "no" });

        // One of two was sent and came back; the other can still be packed.
        const half = await newOrder(2);
        expect((await advance(half)).status).toBe(200);
        await deliver(half, 1);
        await bringBack(half, 1);
        await refund(half);
        expect(await shown(half)).toMatchObject(NO_MONEY);

        // The new product of an exchange is not sent yet.
        const exchanged = await newOrder(1);
        expect((await advance(exchanged)).status).toBe(200);
        await deliver(exchanged, 1);
        const { back } = await exchange(exchanged, 1, 5000);
        await shop.receive(back);
        await refund(exchanged);
        expect(await shown(exchanged)).toMatchObject(NO_MONEY);
      });

      it("Mark packed: stopped only when all the money went back", async () => {
        const mark = async (id: string, quantity: number) => {
          const row = (await api.get("/admin/order-queue?limit=200", opts())).data.orders.find(
            (o: { id: string }) => o.id === id,
          );
          const res = await api.post(
            `/admin/orders/${id}/fulfillments`,
            { items: [{ id: await shop.itemOf(id), quantity }] },
            { ...opts(), headers: { ...opts().headers, "x-order-queue": "1" } },
          );
          return [row.to_pack.length, res.status, res.data.code];
        };
        const extra = await newOrder(2);
        expect((await advance(extra, 6000)).status).toBe(200);
        await edit(extra, 1);
        await refund(extra, 920);
        expect(await mark(extra, 1)).toEqual([1, 200, undefined]);

        // The rest is cash on delivery.
        const part = await newOrder(1);
        expect((await advance(part, 1000)).status).toBe(200);
        await refund(part, 400);
        expect(await mark(part, 1)).toEqual([1, 200, undefined]);

        const all = await newOrder(1);
        expect((await advance(all, 1000)).status).toBe(200);
        await refund(all);
        expect(await mark(all, 1)).toEqual([0, 409, "order_refunded"]);

        // In parts that do not add up exactly in a computer.
        const parts = await newOrder(1);
        expect((await advance(parts)).status).toBe(200);
        for (const amount of [2356.63, 2475.93, 247.44]) await refund(parts, amount);
        expect(await shown(parts)).toMatchObject(NO_MONEY);
        expect(await mark(parts, 1)).toEqual([0, 409, "order_refunded"]);
      });

      it("refunded first, then the product comes back: only what the shop still owes is too much", async () => {
        /** Two products, paid and delivered; one comes back after `first` was refunded. */
        const order = async (first?: number | "all") => {
          const id = await newOrder(2);
          expect((await advance(id)).status).toBe(200);
          await deliver(id, 2);
          const r = await shop.beginReturn(id, 1);
          await post(`/admin/returns/${r.id}/request`);
          if (first) await refund(id, first === "all" ? undefined : first);
          // Before it is here the shop owes nothing.
          expect((await shown(id)).too_much).toBeUndefined();
          await shop.receive(r);
          expect((await money(id)).owed).toBe(-5000);
          return id;
        };
        const done = await order(5000);
        expect(await shown(done)).toMatchObject({ queue: "paid", csv: "yes" });
        expect((await shown(done)).too_much).toBeUndefined();

        const all = await order("all");
        expect(await shown(all)).toMatchObject(NO_MONEY);
        expect((await shown(all)).too_much).toBeUndefined();

        expect(await shown(await order())).toMatchObject(tooMuch(5000));

        const part = await order(2000);
        expect(await shown(part)).toMatchObject(tooMuch(3000));
        await refund(part, 3000);
        expect(await shown(part)).toMatchObject({ queue: "paid", csv: "yes" });
        expect((await shown(part)).too_much).toBeUndefined();

        // The rest as store credit: a line below 0, as Medusa's own refund form writes it.
        const kept = await order(2000);
        const line = { amount: -3000, reference: "refund", reference_id: kept };
        await post(`/admin/orders/${kept}/credit-lines`, line);
        expect(await shown(kept)).toMatchObject({ queue: "paid", csv: "yes" });
        expect((await shown(kept)).too_much).toBeUndefined();
      });

      it("the same with a refund reason, a claim and an exchange for a cheaper one", async () => {
        const { refund_reason } = await post("/admin/refund-reasons", {
          label: "Faulty product",
          code: "faulty",
        });
        const paid = async () => {
          const id = await newOrder(2);
          expect((await advance(id)).status).toBe(200);
          await deliver(id, 2);
          return id;
        };
        const give = async (id: string, amount: number) => {
          const payment = (await payments(id)).payment_collections
            .flatMap((c) => c.payments)
            .find((p) => p.captures.length)!;
          await post(`/admin/payments/${payment.id}/refund`, {
            amount,
            refund_reason_id: refund_reason.id,
          });
        };
        const claimed = await paid();
        const items = [{ id: await shop.itemOf(claimed), quantity: 1 }];
        const { claim } = await post("/admin/claims", { order_id: claimed, type: "refund" });
        await post(`/admin/claims/${claim.id}/claim-items`, { items });
        const { return: back } = await post(`/admin/claims/${claim.id}/inbound/items`, { items });
        await post(`/admin/claims/${claim.id}/request`);
        await give(claimed, 5000);
        await shop.receive({ id: back.id, items });
        expect((await money(claimed)).owed).toBe(-5000);
        expect(await shown(claimed)).toMatchObject({ queue: "paid", csv: "yes" });

        const cheaper = await paid();
        const change = await exchange(cheaper, 1, 4000);
        await give(cheaper, 1000);
        await shop.receive(change.back);
        expect(await shown(cheaper)).toMatchObject({ queue: "paid", csv: "yes" });
        expect((await shown(cheaper)).too_much).toBeUndefined();
      });

      it("a cancelled order stays as it was", async () => {
        const unpaid = await newOrder(1);
        await post(`/admin/orders/${unpaid}/cancel`);
        expect(await shown(unpaid)).toEqual({
          queue: "no",
          csv: "no",
          page: "canceled",
          list: "canceled",
        });
        // Cancelled with an advance on it: not "paid", and not a sale that was paid too much.
        const id = await newOrder(2);
        expect((await advance(id, 6000)).status).toBe(200);
        await edit(id, 1);
        await getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw(`update "order" set status = 'canceled', canceled_at = now() where id = ?`, [id]);
        expect(await shown(id)).toEqual(OWES);
        await post(`/admin/orders/${id}/archive`);
        expect(await shown(id)).toEqual(OWES);
      });

      it("paid online: the same rules", async () => {
        const id = await newOrder(2);
        await besideBkash(id, "captured");
        expect(await shown(id)).toEqual(OWES);
        await edit(id, 3);
        expect(await money(id)).toMatchObject({ owed: 13080, recorded: 2000 });
        expect(await shown(id)).toEqual(OWES);
        await sell(id, 3);
        expect(await money(id)).toMatchObject({ owed: 0, recorded: 15080 });
        expect(await shown(id)).toEqual(PAID);

        // All of it was paid before the delivery, then a product is added.
        const all = await newOrder(1);
        expect((await advance(all)).status).toBe(200);
        expect(await shown(all)).toEqual(PAID);
        await edit(all, 2);
        expect(await money(all)).toMatchObject({ owed: 5000 });
        expect(await shown(all)).toEqual(OWES);
      });
    });
  },
});
