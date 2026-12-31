import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
import type { CodCashResult, CodCashRow } from "../../src/lib/cod-cash";
import { withOrderMetadataLock } from "../../src/lib/order-metadata";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Cash on Delivery money of delivered parcels (issue 499): the list, and recording several orders
// at once under each order's own lock. Test data only.

type Staff = Awaited<ReturnType<typeof staffUser>>;
type Money = { captured_at: unknown; captures: { amount: unknown; created_by: string | null }[] };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET and POST /admin/cod-cash", () => {
      let manager: Staff;
      let accounts: Staff;
      const opts = (staff: Staff) => ({ headers: staff.headers, validateStatus: () => true });
      const post = async (path: string, body: object = {}) => {
        const res = await api.post(path, body, opts(manager));
        expect([path, res.status, res.status === 200 ? "" : res.data]).toEqual([path, 200, ""]);
        return res.data;
      };
      const graph = async <T>(entity: string, fields: string[], filters: object) =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({ entity, fields, filters })
        ).data as unknown as T[];

      beforeEach(async () => {
        await seedRoles(getContainer());
        manager = await staffUser(getContainer(), "manager");
        accounts = await staffUser(getContainer(), "accounts");
      });

      const newOrder = async (quantity = 1) =>
        (
          await placeOrder(api, getContainer(), {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            quantity,
          })
        ).order;

      /** Packs `quantity` of the order's one product; returns ship and deliver for that parcel. */
      async function pack(orderId: string, quantity = 1) {
        const read = async () =>
          (
            await graph<{ items: { id: string }[]; fulfillments: { id: string }[] }>(
              "order",
              ["items.id", "fulfillments.id"],
              { id: orderId },
            )
          )[0]!;
        const before = await read();
        const items = [{ id: before.items[0]!.id, quantity }];
        await post(`/admin/orders/${orderId}/fulfillments`, { items });
        const known = new Set(before.fulfillments.map((f) => f.id));
        const id = (await read()).fulfillments.find((f) => !known.has(f.id))!.id;
        const base = `/admin/orders/${orderId}/fulfillments/${id}`;
        return {
          shipOwn: (carried_by?: string) =>
            post(`${base}/shipments`, {
              items,
              labels: [],
              additional_data: { courier: "own_delivery", ...(carried_by && { carried_by }) },
            }),
          ship: (courier: string, tracking_number: string) =>
            post(`${base}/shipments`, {
              items,
              labels: [{ tracking_number, tracking_url: "", label_url: "" }],
              additional_data: { courier },
            }),
          deliver: () => post(`${base}/mark-as-delivered`),
          cancel: () => post(`${base}/cancel`),
        };
      }
      async function delivered(courier = "Pathao", tracking = "PATHAO-1") {
        const order = await newOrder();
        const parcel = await pack(order.id);
        await parcel.ship(courier, tracking);
        await parcel.deliver();
        return order;
      }

      const list = async (staff = accounts) => {
        const res = await api.get("/admin/cod-cash", opts(staff));
        expect(res.status).toBe(200);
        return res.data.orders as CodCashRow[];
      };
      const receive = (rows: { order_id: string; amount: number | null }[], staff = accounts) =>
        api.post(
          "/admin/cod-cash",
          { orders: rows.map(({ order_id, amount }) => ({ order_id, amount })) },
          opts(staff),
        );
      const resultsOf = (res: { status: number; data: { results: CodCashResult[] } }) => {
        expect(res.status).toBe(200);
        return res.data.results.map((r) => r.result);
      };
      const moneyOf = async (orderId: string) =>
        (
          await graph<{
            transactions: { amount: unknown }[];
            payment_collections: { payments: Money[] }[];
          }>(
            "order",
            [
              "transactions.amount",
              "payment_collections.payments.captured_at",
              "payment_collections.payments.captures.amount",
              "payment_collections.payments.captures.created_by",
            ],
            { id: orderId },
          )
        )[0]!;
      /** What is recorded on the order, by its payments and by its transactions. */
      const recorded = async (orderId: string) => {
        const o = await moneyOf(orderId);
        return {
          captures: o.payment_collections
            .flatMap((c) => c.payments.flatMap((p) => p.captures ?? []))
            .map((c) => Number(c.amount)),
          transactions: (o.transactions ?? []).map((t) => Number(t.amount)),
        };
      };
      const audits = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.cash_received" });

      it("lists delivered orders by who has the cash, oldest first, and records several at once", async () => {
        const first = await delivered("Pathao", "PATHAO-1");
        const second = await delivered("Karim", "OWN-1042");
        // Not delivered yet: not in the list.
        await (await pack((await newOrder()).id)).ship("Pathao", "PATHAO-2");

        const rows = await list();
        expect(rows).toEqual([
          {
            order_id: first.id,
            display_id: first.display_id,
            delivered_at: expect.any(String),
            courier: "Pathao",
            own_delivery: false,
            carried_by: null,
            tracking_number: "PATHAO-1",
            parcels: 1,
            amount: expect.any(Number),
          },
          expect.objectContaining({
            order_id: second.id,
            courier: "Karim",
            tracking_number: "OWN-1042",
          }),
        ]);
        expect(JSON.stringify(rows)).not.toMatch(/01700000000|example\.test|Shopper/);

        expect(resultsOf(await receive(rows))).toEqual(["recorded", "recorded"]);
        expect(await list()).toEqual([]);
        for (const r of rows) {
          expect(await recorded(r.order_id)).toEqual({
            captures: [r.amount],
            transactions: [r.amount],
          });
        }
        const payment = (await moneyOf(first.id)).payment_collections[0]!.payments[0]!;
        expect(payment.captured_at).toBeTruthy();
        expect(payment.captures[0]!.created_by).toBe(accounts.user.id);

        const entries = await audits();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          entity_type: "payment",
          actor_user_id: accounts.user.id,
          actor_role: "accounts",
          after: {
            total: rows[0]!.amount! + rows[1]!.amount!,
            in_hand: "not counted",
            orders: rows.map((r) => ({ order: r.display_id, amount: r.amount })),
          },
        });

        // A second click records nothing and writes no entry.
        expect(resultsOf(await receive(rows))).toEqual(["nothing_open", "nothing_open"]);
        expect((await recorded(first.id)).captures).toHaveLength(1);
        expect(await audits()).toHaveLength(1);
      });

      it("the cash in hand, the difference and why are in the activity log (#2088)", async () => {
        const send = (rows: CodCashRow[], cash: object) =>
          api.post(
            "/admin/cod-cash",
            { orders: rows.map(({ order_id, amount }) => ({ order_id, amount })), cash },
            opts(accounts),
          );
        for (const n of [1, 2, 3, 4, 5]) await delivered("Pathao", `PATHAO-${n}`);
        const [one, two, three, four, five] = (await list()) as [
          CodCashRow,
          CodCashRow,
          CodCashRow,
          CodCashRow,
          CodCashRow,
        ];
        const expected = one.amount! + two.amount!;

        const reason = "The courier took its charge";
        for (const bad of [
          { in_hand: expected - 493 },
          { in_hand: expected - 493, reason: "  a " },
          { in_hand: expected + 1, reason: "x".repeat(201) },
          { in_hand: -1, reason },
          { in_hand: 10.5, reason },
          { reason },
        ]) {
          expect((await send([one, two], bad)).status).toBe(400);
        }
        // The same order twice would double the total.
        expect((await send([one, one], { in_hand: expected, reason })).status).toBe(400);
        expect(await list()).toHaveLength(5);
        expect(await audits()).toEqual([]);

        const short = { in_hand: expected - 493, reason: ` ${reason} ` };
        expect(resultsOf(await send([one, two], short))).toEqual(["recorded", "recorded"]);
        // Paid in full as before: nothing less is recorded, and nothing is refunded.
        for (const r of [one, two]) {
          expect(await recorded(r.order_id)).toEqual({
            captures: [r.amount],
            transactions: [r.amount],
          });
        }
        expect(resultsOf(await send([three], { in_hand: three.amount! }))).toEqual(["recorded"]);
        const more = { in_hand: four.amount! + 50, reason: "A tip for the shop" };
        expect(resultsOf(await send([four], more))).toEqual(["recorded"]);
        // An order that was not recorded is named: its money is in the counted cash.
        const both = { in_hand: one.amount! + five.amount! };
        expect(resultsOf(await send([one, five], both))).toEqual(["nothing_open", "recorded"]);
        const after = (await audits()).map((e) => e.after as { orders: unknown });
        expect(after).toHaveLength(4);
        expect(after).toContainEqual({
          total: four.amount,
          expected: four.amount,
          ...more,
          difference: 50,
          orders: [{ order: four.display_id, amount: four.amount }],
        });
        expect(after).toContainEqual({
          total: five.amount,
          expected: both.in_hand,
          ...both,
          difference: 0,
          not_recorded: [one.display_id],
          orders: [{ order: five.display_id, amount: five.amount }],
        });
        expect(after).toContainEqual({
          total: expected,
          expected,
          in_hand: expected - 493,
          difference: -493,
          reason,
          orders: [one, two].map((r) => ({ order: r.display_id, amount: r.amount })),
        });
        expect(after).toContainEqual({
          total: three.amount,
          expected: three.amount,
          in_hand: three.amount,
          difference: 0,
          orders: [{ order: three.display_id, amount: three.amount }],
        });
      });

      it("two people at the same time, or the order page's own button, record it once", async () => {
        const a = await delivered();
        const b = await delivered();
        const rows = await list();
        const answers = await Promise.all([
          receive(rows, accounts),
          receive([...rows].reverse(), manager),
        ]);
        expect(answers.flatMap(resultsOf).sort()).toEqual([
          "nothing_open",
          "nothing_open",
          "recorded",
          "recorded",
        ]);
        for (const o of [a, b]) {
          const { captures, transactions } = await recorded(o.id);
          expect([captures.length, transactions.length]).toEqual([1, 1]);
        }

        const c = await delivered();
        const [row] = await list();
        const [payment] = await graph<{ id: string }>("payment", ["id"], {
          provider_id: COD_PROVIDER,
          captured_at: null,
          canceled_at: null,
        });
        await Promise.all([
          receive([row!]).then(resultsOf),
          api.post(`/admin/payments/${payment!.id}/capture`, {}, opts(manager)),
        ]);
        expect(await recorded(c.id)).toEqual({
          captures: [row!.amount],
          transactions: [row!.amount],
        });
      });

      it("reads the order again under its lock: what changed while it waited is not recorded", async () => {
        const order = await delivered();
        const [row] = await list();
        let answer: ReturnType<typeof receive> | undefined;
        await withOrderMetadataLock(getContainer(), order.id, async () => {
          answer = receive([row!]);
          // Long enough for the request to be waiting for the lock.
          await new Promise((r) => setTimeout(r, 1500));
          const [payment] = await graph<{ id: string }>("payment", ["id"], {
            provider_id: COD_PROVIDER,
          });
          await capturePaymentWorkflow(getContainer()).run({ input: { payment_id: payment!.id } });
        });
        expect(resultsOf(await answer!)).toEqual(["nothing_open"]);
        expect((await recorded(order.id)).captures).toEqual([row!.amount]);
      });

      it("an edited or cancelled order is not recorded, and does not stop the others", async () => {
        const edited = await delivered();
        const cancelled = await newOrder();
        const good = await delivered();
        const before = await list();
        expect(before.map((r) => r.order_id)).toEqual([edited.id, good.id]);

        await post("/admin/order-edits", { order_id: edited.id });
        const [{ items }] = (await graph<{ items: { variant_id: string }[] }>(
          "order",
          ["items.variant_id"],
          { id: edited.id },
        )) as [{ items: { variant_id: string }[] }];
        await post(`/admin/order-edits/${edited.id}/items`, {
          items: [{ variant_id: items[0]!.variant_id, quantity: 1 }],
        });
        await post(`/admin/order-edits/${edited.id}/confirm`);
        await post(`/admin/orders/${cancelled.id}/cancel`);

        const after = await list();
        expect(after.map((r) => [r.order_id, r.amount])).toEqual([
          [edited.id, null],
          [good.id, before[1]!.amount],
        ]);
        const other = { ...before[1]!, amount: before[1]!.amount! + 1 };
        expect(resultsOf(await receive([other]))).toEqual(["changed"]);
        const res = await receive([
          before[0]!,
          { order_id: cancelled.id, amount: 5000 },
          { order_id: "order_unknown", amount: 5000 },
          before[1]!,
        ]);
        expect(resultsOf(res)).toEqual(["check", "nothing_open", "nothing_open", "recorded"]);
        expect((await recorded(edited.id)).captures).toEqual([]);
        expect((await recorded(cancelled.id)).captures).toEqual([]);
        const [entry] = await audits();
        expect(entry!.after).toEqual({
          total: before[1]!.amount,
          in_hand: "not counted",
          orders: [{ order: good.display_id, amount: before[1]!.amount }],
        });

        // Staff settle the edited order on its own page: what the courier collected, then the rest
        // (issue 1845). Then it leaves the list.
        const received = `/admin/orders/${edited.id}/cash-collected`;
        await post(received, { amount: before[0]!.amount, open: 10080 });
        expect((await list()).map((r) => r.order_id)).toEqual([edited.id]);
        await post(received, { amount: 5000, open: 5000 });
        expect(await list()).toEqual([]);
      });

      it("several parcels in one order: one row, for the parcel that collected the cash", async () => {
        const order = await newOrder(2);
        const one = await pack(order.id);
        const two = await pack(order.id);
        await one.ship("Pathao", "PATHAO-1");
        await two.ship("Karim", "OWN-1042");
        // The second parcel had no cash to collect: nobody holds money for this order yet.
        await two.deliver();
        expect(await list()).toEqual([]);

        await one.deliver();
        const rows = await list();
        expect(rows).toEqual([
          expect.objectContaining({
            order_id: order.id,
            courier: "Pathao",
            tracking_number: "PATHAO-1",
            parcels: 2,
            amount: expect.any(Number),
          }),
        ]);
        expect(resultsOf(await receive(rows))).toEqual(["recorded"]);
        expect((await recorded(order.id)).captures).toEqual([rows[0]!.amount]);
      });

      it("delivered without being marked shipped: only the parcel with the cash is recorded", async () => {
        const order = await newOrder(2);
        const one = await pack(order.id);
        await (await pack(order.id)).deliver();
        expect(await list()).toEqual([]);

        // The parcel with the cash is cancelled: it is packed again, nobody has collected yet.
        await one.cancel();
        expect(await list()).toEqual([]);

        await (await pack(order.id)).deliver();
        const rows = await list();
        const total = Number(
          (await graph<{ total: number }>("order", ["total"], { id: order.id }))[0]!.total,
        );
        expect(rows).toEqual([expect.objectContaining({ order_id: order.id, amount: total })]);
        expect(resultsOf(await receive(rows))).toEqual(["recorded"]);
        expect((await recorded(order.id)).captures).toEqual([total]);
      });

      it("own delivery: who carried it, without a tracking number, and recorded the same way", async () => {
        for (const name of ["Test Carrier", undefined]) {
          const parcel = await pack((await newOrder()).id);
          await parcel.shipOwn(name);
          await parcel.deliver();
        }
        const rows = await list();
        expect(rows).toEqual(
          ["Test Carrier", null].map((carried_by) =>
            expect.objectContaining({
              courier: "Own delivery",
              own_delivery: true,
              carried_by,
              tracking_number: null,
              amount: expect.any(Number),
            }),
          ),
        );
        expect(resultsOf(await receive(rows))).toEqual(["recorded", "recorded"]);
        expect(await list()).toEqual([]);
      });

      it("a part handed over without delivery never has the cash of an order that is delivered", async () => {
        const order = await newOrder(2);
        const [{ items }] = (await graph("order", ["items.id", "items.product_id"], {
          id: order.id,
        })) as [{ items: { id: string; product_id: string }[] }];
        // One line stands for a product without delivery and one with: what it says when a parcel
        // is packed decides that parcel's kind.
        const delivery = (requires_shipping: boolean) =>
          getContainer()
            .resolve(Modules.ORDER)
            .updateOrderLineItems(items[0]!.id, { requires_shipping });
        // Medusa packs a line for delivery only when its product has a shipping profile.
        const [profile] = await getContainer().resolve(Modules.FULFILLMENT).listShippingProfiles();
        await getContainer()
          .resolve(ContainerRegistrationKeys.LINK)
          .create({
            [Modules.PRODUCT]: { product_id: items[0]!.product_id },
            [Modules.FULFILLMENT]: { shipping_profile_id: profile!.id },
          });
        await delivery(false);
        const part = await pack(order.id);
        await delivery(true);
        await part.deliver();
        const amount = Number(
          (await graph<{ total: number }>("order", ["total"], { id: order.id }))[0]!.total,
        );
        // The real parcel is still to come: not listed, and a tick made up by hand is refused.
        expect(await list()).toEqual([]);
        expect(resultsOf(await receive([{ order_id: order.id, amount }]))).toEqual([
          "nothing_open",
        ]);

        const real = await pack(order.id);
        await real.ship("Pathao", "PATHAO-1");
        expect(await list()).toEqual([]);
        await real.deliver();
        const rows = await list();
        expect(rows).toEqual([
          expect.objectContaining({ courier: "Pathao", tracking_number: "PATHAO-1", amount }),
        ]);

        // No part of the order needs delivery (a product may just miss its shipping profile): the
        // part counts like any parcel.
        const only = await newOrder();
        const [line] = await graph<{ items: { id: string }[] }>("order", ["items.id"], {
          id: only.id,
        });
        await getContainer()
          .resolve(Modules.ORDER)
          .updateOrderLineItems(line!.items[0]!.id, { requires_shipping: false });
        await (await pack(only.id)).deliver();
        expect((await list()).map((r) => [r.order_id, r.amount])).toEqual([
          [order.id, amount],
          [only.id, expect.any(Number)],
        ]);
      });

      it("only roles with payments.mark_paid; a wrong body records nothing", async () => {
        const order = await delivered();
        const [row] = await list();
        for (const role of ["order_manager", "sales_showroom", "warehouse_stock"]) {
          const staff = await staffUser(getContainer(), role);
          expect([role, (await api.get("/admin/cod-cash", opts(staff))).status]).toEqual([
            role,
            403,
          ]);
          expect([role, (await receive([row!], staff)).status]).toEqual([role, 403]);
        }
        const many = Array.from({ length: 51 }, () => row!);
        for (const bad of [[], many, [{ ...row!, amount: null }], [{ ...row!, amount: 0 }]]) {
          expect((await receive(bad)).status).toBe(400);
        }
        expect((await recorded(order.id)).captures).toEqual([]);
        expect(await audits()).toEqual([]);
      });
    });
  },
});
