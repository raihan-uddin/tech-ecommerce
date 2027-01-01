import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { exchangeMoneyOf, exchangeViews, orderExchanges } from "../../src/lib/order-exchange";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// The old product of an exchange or claim never comes back (issue 2003): staff close its return and
// say whether the customer pays for it. One product of 5,000 taka and 80 delivery. Test data only.

type Kind = "exchange" | "claim";
type Replacement = {
  id: string;
  kind: Kind;
  state: string;
  owed: number;
  sent_back: boolean;
  reason: string | null;
  not_charged: number;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the old product of an exchange or claim does not come back", () => {
      let container: MedusaContainer;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const send = (path: string, body: object = {}, staff = owner) =>
        api.post(path, body, { headers: staff.headers, validateStatus: () => true });
      const post = async (path: string, body: object = {}) => {
        const res = await send(path, body);
        expect([path, res.status, res.status === 200 ? "" : res.data]).toEqual([path, 200, ""]);
        return res.data;
      };
      const get = async (path: string) => (await api.get(path, { headers: owner.headers })).data;
      const graph = async <T>(entity: string, fields: string[], id: string) =>
        (
          await container
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({ entity, fields, filters: { id } })
        ).data[0] as unknown as T;

      beforeEach(async () => {
        container = getContainer();
        await seedRoles(container);
        owner = await staffUser(container, "owner");
      });

      const pack = async (order: string, items: { id: string; quantity: number }[]) => {
        const read = async () =>
          (
            await graph<{ fulfillments: { id: string }[] }>("order", ["fulfillments.id"], order)
          ).fulfillments.map((f) => f.id);
        const known = await read();
        await post(`/admin/orders/${order}/fulfillments`, { items });
        const base = `/admin/orders/${order}/fulfillments/${(await read()).find((f) => !known.includes(f))}`;
        return {
          cancel: () => post(`${base}/cancel`),
          ship: () =>
            post(`${base}/shipments`, {
              items,
              labels: [{ tracking_number: "TRACK-2003", tracking_url: "", label_url: "" }],
              additional_data: { courier: "Pathao" },
            }),
          deliver: () => post(`${base}/mark-as-delivered`),
        };
      };

      /** Delivered and paid, then an exchange or claim: one old product back, one new to send. */
      const begin = async (kind: Kind, quantity = 1, wayBack?: string, fee = 0) => {
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity,
        });
        const id = order.id;
        const { items, payment_collections } = await graph<{
          items: { id: string; variant_id: string }[];
          payment_collections: { payments: { id: string }[] }[];
        }>("order", ["items.id", "items.variant_id", "payment_collections.payments.id"], id);
        const old = items[0]!;
        const parcel = await pack(id, [{ id: old.id, quantity }]);
        await parcel.ship();
        await parcel.deliver();
        await post(`/admin/payments/${payment_collections[0]!.payments[0]!.id}/capture`);

        const change = (
          await post(`/admin/${kind}s`, {
            order_id: id,
            ...(kind === "claim" && { type: "replace" }),
          })
        )[kind].id as string;
        const base = `/admin/${kind}s/${change}`;
        const back = [{ id: old.id, quantity }];
        if (kind === "claim") {
          await post(`${base}/claim-items`, { items: back });
        }
        await post(`${base}/inbound/items`, { items: back });
        await post(`${base}/outbound/items`, { items: [{ variant_id: old.variant_id, quantity }] });
        if (wayBack) {
          await post(`${base}/inbound/shipping-method`, {
            shipping_option_id: wayBack,
            custom_amount: fee,
          });
        }
        await post(`${base}/request`);
        const lines = (await graph<{ items: { id: string }[] }>("order", ["items.id"], id)).items;
        const returnId = (await get(`${base}?fields=id,return_id`))[kind].return_id as string;
        return {
          id,
          base,
          change,
          returnId,
          old: old.id,
          fresh: [{ id: lines.find((l) => l.id !== old.id)!.id, quantity }],
        };
      };

      const replacements = async (id: string) =>
        (await get(`/admin/orders/${id}/return-notices`)).replacements as Replacement[];
      const inReturns = async (id: string) =>
        ((await get("/admin/order-queue?tab=returns")).orders as { id: string }[]).some(
          (o) => o.id === id,
        );
      const state = async (id: string) => {
        const o = await graph<{
          summary: { pending_difference: number };
          payment_collections: {
            payments: {
              amount: number;
              canceled_at: string | null;
              captured_at: string | null;
              captures: { amount: number }[];
              refunds: unknown[];
            }[];
          }[];
          credit_lines: { amount: number; reference: string; reference_id: string }[];
        }>(
          "order",
          [
            "summary.*",
            "credit_lines.*",
            "payment_collections.payments.*",
            "payment_collections.payments.captures.amount",
            "payment_collections.payments.refunds.id",
          ],
          id,
        );
        const payments = o.payment_collections.flatMap((c) => c.payments);
        return {
          owed: Number(o.summary.pending_difference),
          open: payments
            .filter((p) => !p.canceled_at && !p.captured_at)
            .map((p) => Number(p.amount)),
          recorded: payments.flatMap((p) => p.captures).reduce((n, c) => n + Number(c.amount), 0),
          refunds: payments.flatMap((p) => p.refunds).length,
          credits: o.credit_lines.map((c) => [Number(c.amount), c.reference, c.reference_id]),
        };
      };
      /** What the customer's order page reads about it. */
      const customerReads = async (id: string) => {
        const exchanges = await orderExchanges(container, [id]);
        const [view] = await exchangeViews(container, { metadata: null }, exchanges, false);
        return {
          to_return: view!.to_return,
          money: (await exchangeMoneyOf(container, exchanges)).get(id),
        };
      };
      const parcels = async (id: string) =>
        (
          (await get(`/admin/orders/${id}/parcel-cash`)).parcels as { cod_amount: number | null }[]
        ).map((p) => p.cod_amount ?? 0);
      const stock = async () =>
        (await container.resolve(Modules.INVENTORY).listInventoryLevels({}, { take: null })).map(
          (l) => [l.inventory_item_id, l.location_id, Number(l.stocked_quantity)],
        );
      const mails = async () =>
        (await container.resolve(Modules.NOTIFICATION).listNotifications({}, { take: null }))
          .map((n) => `${n.template} ${n.trigger_type}`)
          .sort();
      const audits = (action: string, id: string) =>
        container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action, entity_id: id });

      it.each(["exchange", "claim"] as const)(
        "%s: closed only once the new product left; the customer owes the old one until staff take it off",
        async (kind) => {
          const o = await begin(kind);
          const close = (body: object = {}, staff = owner) =>
            send(
              `/admin/returns/${o.returnId}/not-coming`,
              { reason: "customer_keeps", owed: 5000, ...body },
              staff,
            );
          expect(await inReturns(o.id)).toBe(true);
          expect(await replacements(o.id)).toMatchObject([
            {
              id: o.returnId,
              kind,
              state: "waiting",
              owed: 5000,
              sent_back: false,
              not_charged: 0,
            },
          ]);

          // Not sent: its parcel would ask for the price of the old product too.
          const line = `“${kind === "exchange" ? "Exchange" : "Claim"} #${o.change.slice(-7)} requested”`;
          const early = await close();
          expect([early.status, early.data.code]).toEqual([409, "not_sent"]);
          expect(early.data.message).toContain(line);
          expect(early.data.message).not.toContain("already packed");
          const parcel = await pack(o.id, o.fresh);
          const packed = await close();
          expect([packed.status, packed.data.code]).toEqual([409, "not_sent"]);
          expect(packed.data.message).toContain("Then cancel its parcel first.");
          // Booked with a courier and cancelled there: it is still in the shop (issue 1925).
          const { fulfillments } = await graph<{
            fulfillments: { id: string; shipped_at: string | null }[];
          }>("order", ["fulfillments.id", "fulfillments.shipped_at"], o.id);
          await container
            .resolve(Modules.FULFILLMENT)
            .updateFulfillment(fulfillments.find((f) => !f.shipped_at)!.id, {
              metadata: {
                courier_booking: {
                  courier: "pathao",
                  consignment_id: "OLD-0001",
                  tracking_number: "OLD-0001",
                  status: "cancelled",
                  booked_at: "2026-01-01T00:00:00.000Z",
                  status_at: "2026-01-01T00:00:00.000Z",
                },
              },
            });
          const back = await close();
          expect([back.status, back.data.code]).toEqual([409, "not_sent"]);
          await parcel.ship();
          // The email about the new parcel is queued a moment later: wait, or it looks like ours.
          for (let i = 0; i < 100 && (await mails()).length < 4; i++) {
            await new Promise((r) => setTimeout(r, 100));
          }
          expect((await mails()).filter((m) => m.startsWith("order-shipped"))).toHaveLength(2);

          const before = {
            stock: await stock(),
            mails: await mails(),
            parcels: await parcels(o.id),
          };
          const manager = await staffUser(container, "order_manager");
          expect((await close({}, manager)).status).toBe(403);
          expect((await close({ reason: "because" })).status).toBe(400);
          expect((await close({ owed: 4999 })).data.code).toBe("return_changed");
          expect(await inReturns(o.id)).toBe(true);

          expect((await customerReads(o.id)).to_return).toEqual([{ quantity: 1, received: 0 }]);
          // The old product counts as given back while it may still come: nothing to collect.
          expect(await state(o.id)).toMatchObject({ open: [], credits: [] });
          // Two staff at once: one closes it.
          const both = await Promise.all([close(), close()]);
          expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(
            await graph("return", ["status", "received_at", "items.received_quantity"], o.returnId),
          ).toMatchObject({
            status: "canceled",
            received_at: null,
            items: [{ received_quantity: 0 }],
          });
          expect(await inReturns(o.id)).toBe(false);
          expect(await stock()).toEqual(before.stock);
          // What the review request email reads: the exchange or claim went ahead, so it stays off.
          expect(
            await graph("order", ["returns.canceled_at", `returns.${kind}.canceled_at`], o.id),
          ).toMatchObject({
            returns: [{ canceled_at: expect.anything(), [kind]: { canceled_at: null } }],
          });
          expect(await state(o.id)).toEqual({
            owed: 5000,
            open: [5000],
            recorded: 5080,
            refunds: 0,
            credits: [],
          });
          // Not asked for any more, and not "received" either. No amount while staff read "Check"
          // for a parcel: the new one is under way and does not collect what is owed now.
          const cash = (await get(`/admin/orders/${o.id}/parcel-cash`)).parcels;
          expect(cash.map((p: { cod_amount: number | null }) => p.cod_amount)).toContain(null);
          expect(await customerReads(o.id)).toEqual({ to_return: [], money: null });
          // No parcel asks for more than before.
          for (const [i, amount] of (await parcels(o.id)).entries()) {
            expect(amount).toBeLessThanOrEqual(before.parcels[i]!);
          }
          expect((await audits("order.return_not_coming", o.id)).map((e) => e.after)).toEqual([
            {
              return_id: o.returnId,
              [`${kind}_id`]: o.change,
              reason: "customer_keeps",
              owed: 5000,
              sent_back: false,
              note_given: false,
            },
          ]);

          // The customer does not pay for it.
          expect(await replacements(o.id)).toMatchObject([
            { state: "closed", reason: "customer_keeps", not_charged: 5000 },
          ]);
          const take = (body: object = {}, staff = owner) =>
            send(
              `/admin/returns/${o.returnId}/not-charged`,
              { reason: "faulty", amount: 5000, ...body },
              staff,
            );
          expect((await take({}, manager)).status).toBe(403);
          for (const amount of [1, 5001]) expect((await take({ amount })).status).toBe(409);
          const taken = await Promise.all([take(), take()]);
          expect(taken.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(await state(o.id)).toEqual({
            owed: 0,
            open: [],
            recorded: 5080,
            refunds: 0,
            credits: [[5000, "return", o.returnId]],
          });
          expect(await customerReads(o.id)).toEqual({
            to_return: [],
            money: { to_return: 0, paid: 5080, due: 0 },
          });
          expect(await replacements(o.id)).toEqual([]);
          expect((await audits("order.return_not_charged", o.id)).map((e) => e.after)).toEqual([
            { return_id: o.returnId, reason: "faulty", taken_off: 5000 },
          ]);
          expect(await mails()).toEqual(before.mails);
        },
      );

      it("an exchange can be cancelled after its packed parcel was cancelled, as the refusal says", async () => {
        const o = await begin("exchange");
        const parcel = await pack(o.id, o.fresh);
        expect((await send(`${o.base}/cancel`)).status).toBe(400);
        await parcel.cancel();
        await post(`${o.base}/cancel`);
        expect(await graph("return", ["status"], o.returnId)).toMatchObject({ status: "canceled" });
        expect(await inReturns(o.id)).toBe(false);
        expect(await state(o.id)).toMatchObject({ owed: 0, open: [] });
        // Cancelled with its exchange: nothing to take off.
        expect(await replacements(o.id)).toEqual([]);
        const taken = await send(`/admin/returns/${o.returnId}/not-charged`, {
          reason: "other",
          amount: 5000,
        });
        expect(taken.status).toBe(409);
      });

      it("the way back: a label never used is cancelled; one that was sent is closed only as lost, with a note", async () => {
        const fulfillment = container.resolve(Modules.FULFILLMENT);
        // Seeds the store.
        await placeOrder(api, container, { option: DELIVERY_DHAKA, provider: COD_PROVIDER });
        const [like] = (
          await fulfillment.listShippingOptions({}, { relations: ["type"], take: null })
        ).filter((x) => x.type.code === DELIVERY_DHAKA);
        const wayBack = (
          await fulfillment.createShippingOptions({
            name: "Way back",
            price_type: "flat",
            service_zone_id: like!.service_zone_id,
            shipping_profile_id: like!.shipping_profile_id,
            provider_id: like!.provider_id,
            type: { label: "Way back", code: "way-back", description: "Test" },
            rules: [{ attribute: "is_return", operator: "eq", value: "true" }],
          })
        ).id;
        const wayBackOf = async (returnId: string) =>
          (
            await graph<{
              fulfillments: { id: string; shipped_at: unknown; canceled_at: unknown }[];
            }>("return", ["fulfillments.*"], returnId)
          ).fulfillments;

        const unused = await begin("exchange", 1, wayBack, 100);
        await (await pack(unused.id, unused.fresh)).ship();
        // The customer pays 100 for the way back; closed, the order does not ask for it any more.
        expect((await state(unused.id)).owed).toBe(5100);
        expect(await replacements(unused.id)).toMatchObject([{ owed: 5000 }]);
        expect(await wayBackOf(unused.returnId)).toHaveLength(1);
        await post(`/admin/returns/${unused.returnId}/not-coming`, {
          reason: "unreachable",
          owed: 5000,
        });
        expect((await wayBackOf(unused.returnId))[0]!.canceled_at).toBeTruthy();
        expect(await state(unused.id)).toMatchObject({ owed: 5000, open: [5000] });
        const [log] = await audits("order.return_not_coming", unused.id);
        expect(log!.after).toMatchObject({ owed: 5000 });

        const lost = await begin("exchange", 1, wayBack);
        await (await pack(lost.id, lost.fresh)).ship();
        const [label] = await wayBackOf(lost.returnId);
        await fulfillment.updateFulfillment(label!.id, { shipped_at: new Date() });
        expect(await replacements(lost.id)).toMatchObject([{ state: "waiting", sent_back: true }]);
        const close = (body: object) =>
          send(`/admin/returns/${lost.returnId}/not-coming`, { owed: 5000, ...body });
        for (const body of [
          { reason: "customer_keeps", note: "x" },
          { reason: "lost" },
          { reason: "lost", note: "  " },
        ]) {
          const refused = await close(body);
          expect([refused.status, refused.data.code]).toEqual([409, "sent_back"]);
        }
        const before = await stock();
        expect((await close({ reason: "lost", note: "Courier: not found" })).status).toBe(200);
        expect(await wayBackOf(lost.returnId)).toMatchObject([{ canceled_at: null }]);
        expect(await graph("return", ["status", "received_at"], lost.returnId)).toMatchObject({
          status: "canceled",
          received_at: null,
        });
        expect(await inReturns(lost.id)).toBe(false);
        expect(await stock()).toEqual(before);
        const order = await graph<{ metadata: { staff_notes: { text: string }[] } }>(
          "order",
          ["metadata"],
          lost.id,
        );
        expect(order.metadata.staff_notes.map((n) => n.text)).toEqual(["Courier: not found"]);
        const [entry] = await audits("order.return_not_coming", lost.id);
        expect(entry!.after).toMatchObject({ reason: "lost", sent_back: true, note_given: true });
        expect(JSON.stringify(entry)).not.toContain("not found");
      });

      it("part of the old products came: marked as finished with a reason, no money and no stock", async () => {
        const o = await begin("exchange", 2);
        await post(`/admin/returns/${o.returnId}/receive`);
        await post(`/admin/returns/${o.returnId}/receive-items`, {
          items: [{ id: o.old, quantity: 1 }],
        });
        await post(`/admin/returns/${o.returnId}/receive/confirm`);
        expect(await replacements(o.id)).toMatchObject([{ state: "part" }]);
        const waiting = await customerReads(o.id);
        expect(waiting.to_return).toEqual([{ quantity: 2, received: 1 }]);
        const before = [await stock(), await state(o.id)];
        const notice = (body: object) => send(`/admin/returns/${o.returnId}/notice`, body);
        expect((await notice({ finished: true })).status).toBe(400);
        expect(await inReturns(o.id)).toBe(true);
        expect((await notice({ finished: true, reason: "customer_keeps" })).status).toBe(200);
        expect(await inReturns(o.id)).toBe(false);
        expect(await replacements(o.id)).toMatchObject([{ state: "part_finished" }]);
        // Only what came, and no amount: nobody recorded who pays for the one that did not.
        expect(await customerReads(o.id)).toEqual({
          to_return: [{ quantity: 1, received: 1 }],
          money: null,
        });
        expect([await stock(), await state(o.id)]).toEqual(before);
        const [entry] = await audits("order.return_notice", o.id);
        expect(entry!.after).toMatchObject({ finished: true, reason: "customer_keeps" });
        expect((await notice({ finished: false })).status).toBe(200);
        expect(await customerReads(o.id)).toEqual(waiting);
        expect(await inReturns(o.id)).toBe(true);
      });

      /** A new return of the old product, received. */
      const arrives = async (id: string, item: string, quantity: number) => {
        const later = (await post("/admin/returns", { order_id: id })).return.id as string;
        const items = [{ id: item, quantity }];
        await post(`/admin/returns/${later}/request-items`, { items });
        await post(`/admin/returns/${later}/request`);
        await post(`/admin/returns/${later}/receive`);
        await post(`/admin/returns/${later}/receive-items`, { items });
        await post(`/admin/returns/${later}/receive/confirm`);
        return later;
      };

      it.each(["exchange", "claim"] as const)(
        "%s: the old product arrives after its price was taken off: nothing is owed to the customer",
        async (kind) => {
          const o = await begin(kind);
          await (await pack(o.id, o.fresh)).ship();
          const closed = { reason: "customer_keeps", owed: 5000 };
          await post(`/admin/returns/${o.returnId}/not-coming`, closed);
          const off = { reason: "faulty", amount: 5000 };
          await post(`/admin/returns/${o.returnId}/not-charged`, off);
          const later = await arrives(o.id, o.old, 1);
          expect(await state(o.id)).toEqual({
            owed: 0,
            open: [],
            recorded: 5080,
            refunds: 0,
            credits: expect.arrayContaining([
              [5000, "return", o.returnId],
              [-5000, "return_arrived", o.returnId],
            ]),
          });
          expect(await replacements(o.id)).toEqual([]);
          expect(
            (await audits("order.return_arrived_after_all", o.id)).map((e) => e.after),
          ).toEqual([{ return_id: later, closed_return_id: o.returnId, added_again: 5000 }]);
        },
      );

      it("one of two old products arrives after all, then the other: each price is added once", async () => {
        const o = await begin("claim", 2);
        await (await pack(o.id, o.fresh)).ship();
        await post(`/admin/returns/${o.returnId}/not-coming`, { reason: "lost", owed: 10000 });
        await post(`/admin/returns/${o.returnId}/not-charged`, { reason: "lost", amount: 10000 });
        for (const credits of [2, 3]) {
          await arrives(o.id, o.old, 1);
          const now = await state(o.id);
          expect([now.owed, now.open, now.credits.length]).toEqual([0, [], credits]);
        }
        expect((await state(o.id)).credits.map(([amount]) => amount).sort()).toEqual([
          -5000, -5000, 10000,
        ]);
      });

      it("the price is saved again and the step still fails: the next try does not add it twice", async () => {
        const o = await begin("claim", 2);
        const parcel = await pack(o.id, o.fresh);
        await parcel.ship();
        await parcel.deliver();
        await post(`/admin/returns/${o.returnId}/not-coming`, { reason: "other", owed: 10000 });
        await post(`/admin/returns/${o.returnId}/not-charged`, { reason: "faulty", amount: 10000 });
        // One replacement comes back: the shop owes the customer 5,000 for it.
        await arrives(o.id, o.fresh[0]!.id, 1);
        expect((await state(o.id)).owed).toBe(-5000);

        const orders = container.resolve(Modules.ORDER);
        const confirm = orders.confirmOrderChange.bind(orders) as (...a: unknown[]) => unknown;
        let failed = 0;
        const spy = jest.spyOn(orders, "confirmOrderChange").mockImplementation((async (
          ...args: unknown[]
        ) => {
          const done = await confirm(...args);
          const added = (await state(o.id)).credits.some(([, name]) => name === "return_arrived");
          if (added && !failed++) throw new Error("test failure");
          return done;
        }) as never);
        await arrives(o.id, o.old, 1);
        spy.mockRestore();
        expect(failed).toBeGreaterThan(0);
        const now = await state(o.id);
        expect(now.credits.map(([amount]) => amount).sort()).toEqual([-5000, 10000]);
        expect(now.owed).toBe(-5000);
      });

      it("it arrives and its price was not taken off: the customer owes nothing any more", async () => {
        const o = await begin("claim");
        await (await pack(o.id, o.fresh)).ship();
        await post(`/admin/returns/${o.returnId}/not-coming`, { reason: "other", owed: 5000 });
        await arrives(o.id, o.old, 1);
        expect(await state(o.id)).toMatchObject({ owed: 0, open: [], credits: [] });
      });

      it("the replacement comes back after the price was taken off: that money may be given back", async () => {
        const o = await begin("claim");
        const parcel = await pack(o.id, o.fresh);
        await parcel.ship();
        await parcel.deliver();
        await post(`/admin/returns/${o.returnId}/not-coming`, { reason: "other", owed: 5000 });
        await post(`/admin/returns/${o.returnId}/not-charged`, { reason: "faulty", amount: 5000 });
        await arrives(o.id, o.fresh[0]!.id, 1);
        const now = await state(o.id);
        expect([now.owed, now.credits.length]).toEqual([-5000, 1]);
      });

      it("only for the return of an exchange or claim", async () => {
        const body = { reason: "other", owed: 0 };
        expect((await send("/admin/returns/return_none/not-coming", body)).status).toBe(404);
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const { items } = await graph<{ items: { id: string }[] }>("order", ["items.id"], order.id);
        const line = [{ id: items[0]!.id, quantity: 1 }];
        const parcel = await pack(order.id, line);
        await parcel.ship();
        await parcel.deliver();
        const own = (await post("/admin/returns", { order_id: order.id })).return.id as string;
        await post(`/admin/returns/${own}/request-items`, { items: line });
        await post(`/admin/returns/${own}/request`);
        const refused = await send(`/admin/returns/${own}/not-coming`, { ...body, owed: 5080 });
        expect([refused.status, refused.data.code]).toEqual([409, "return_changed"]);
      });
    });
  },
});
