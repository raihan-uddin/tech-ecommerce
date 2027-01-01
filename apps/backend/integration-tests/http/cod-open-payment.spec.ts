import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  capturePaymentWorkflow,
  confirmOrderEditRequestWorkflow,
  createOrderPaymentCollectionWorkflow,
  createPromotionsWorkflow,
  processPaymentWorkflow,
} from "@medusajs/medusa/core-flows";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { cancelBlock, CANCEL_FIELDS, type CancelRow } from "../../src/lib/order-cancel";
import { emailDataFor } from "../../src/lib/email/order-emails";
import { buildInvoices } from "../../src/lib/invoice/data";
import { exchangeMoneyOf, orderExchanges } from "../../src/lib/order-exchange";
import { orderMetadataLockKey, withOrderMetadataLock } from "../../src/lib/order-metadata";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { buildLabels } from "../../src/lib/parcel-label/data";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { loadShipments } from "../../src/lib/shipments-list";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { resetBkashTokens } from "../../src/lib/payments/bkash";
import { BKASH_KEYS, mockBkash } from "../helpers/bkash-mock";
import openCashBesideOnline from "../../src/subscribers/open-cash-beside-online";
import { placeOrder, recordAdvance } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// One correct open cash payment after an order edit, a return or a credit line (issue 1845). Orders
// here are n × 5,000 + 80 delivery taka. Test data only.

type Money = {
  summary: { pending_difference: number };
  payment_collections: {
    id: string;
    status: string;
    amount: number;
    payments: {
      id: string;
      amount: number;
      canceled_at: string | null;
      captured_at: string | null;
      captures: { amount: number }[];
    }[];
  }[];
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the open payment of a cash order", () => {
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const opts = () => ({ headers: owner.headers, validateStatus: () => true });
      const send = (path: string, body: object = {}) => api.post(path, body, opts());
      const post = async (path: string, body: object = {}) => {
        const res = await send(path, body);
        expect([path, res.status, res.status === 200 ? "" : res.data]).toEqual([path, 200, ""]);
        return res.data;
      };
      const graph = async <T>(fields: string[], id: string) =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({ entity: "order", fields, filters: { id } })
        ).data[0] as unknown as T;

      beforeEach(async () => {
        await seedRoles(getContainer());
        owner = await staffUser(getContainer(), "owner");
      });
      afterEach(() => jest.restoreAllMocks());

      const newOrder = async (quantity = 2, provider = COD_PROVIDER, option = DELIVERY_DHAKA) =>
        (await placeOrder(api, getContainer(), { option, provider, quantity })).order.id;
      const itemOf = async (id: string) =>
        (await graph<{ items: { id: string }[] }>(["items.id"], id)).items[0]!.id;
      const payments = async (id: string) =>
        await graph<Money>(
          [
            "summary.*",
            "payment_collections.*",
            "payment_collections.payments.*",
            "payment_collections.payments.captures.amount",
          ],
          id,
        );
      /** Owed, the open amounts (one per open payment), what was recorded, collections to be paid. */
      const money = async (id: string) => {
        const o = await payments(id);
        const all = o.payment_collections.flatMap((c) => c.payments);
        const got = (p: (typeof all)[number]) =>
          p.captures.reduce((sum, c) => sum + Number(c.amount), 0);
        return {
          owed: Number(o.summary.pending_difference),
          open: all
            .filter((p) => !p.canceled_at && !p.captured_at)
            .map((p) => Number(p.amount) - got(p)),
          recorded: all.reduce((sum, p) => sum + got(p), 0),
          waiting: o.payment_collections.filter((c) => c.status === "not_paid").length,
        };
      };
      const openPayment = async (id: string) =>
        (await payments(id)).payment_collections
          .flatMap((c) => c.payments)
          .find((p) => !p.canceled_at && !p.captured_at)!.id;
      const advance = (id: string, amount?: number, staff = owner) =>
        recordAdvance(api, id, staff, amount);
      const capture = async (id: string, amount?: number) =>
        send(`/admin/payments/${await openPayment(id)}/capture`, amount ? { amount } : {});

      const beginEdit = async (id: string, quantity: number) => {
        await post("/admin/order-edits", { order_id: id });
        await post(`/admin/order-edits/${id}/items/item/${await itemOf(id)}`, { quantity });
      };
      const edit = async (id: string, quantity: number) => {
        await beginEdit(id, quantity);
        await post(`/admin/order-edits/${id}/confirm`);
      };
      const pack = async (id: string, quantity: number) => {
        const items = [{ id: await itemOf(id), quantity }];
        const read = async () =>
          (
            await graph<{ fulfillments: { id: string }[] }>(["fulfillments.id"], id)
          ).fulfillments.map((f) => f.id);
        const known = await read();
        await post(`/admin/orders/${id}/fulfillments`, { items });
        const parcel = (await read()).find((f) => !known.includes(f))!;
        const base = `/admin/orders/${id}/fulfillments/${parcel}`;
        return {
          id: parcel,
          cancel: () => send(`${base}/cancel`),
          ship: () =>
            post(`${base}/shipments`, {
              items,
              labels: [{ tracking_number: "TRACK-001", tracking_url: "", label_url: "" }],
              additional_data: { courier: "Pathao" },
            }),
          deliver: () => post(`${base}/mark-as-delivered`),
        };
      };
      const beginReturn = async (id: string, quantity: number) => {
        const r = (await post("/admin/returns", { order_id: id })).return.id as string;
        const items = [{ id: await itemOf(id), quantity }];
        await post(`/admin/returns/${r}/request-items`, { items });
        return { id: r, items };
      };
      const receive = async (r: { id: string; items: object[] }) => {
        await post(`/admin/returns/${r.id}/receive`);
        await post(`/admin/returns/${r.id}/receive-items`, { items: r.items });
        await post(`/admin/returns/${r.id}/receive/confirm`);
      };
      const parcelCash = async (id: string) =>
        (await api.get(`/admin/orders/${id}/parcel-cash`, opts())).data as {
          parcels: { cod_amount: number | null; sent: number | null }[];
          uncollected: number | null;
        };
      const audits = (id: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.cash_due_changed", entity_id: id });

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

      /** "Cash received" as the order page sends it, with the open amount that it shows. */
      const collected = async (id: string, amount: number, staff = owner, more = {}) => {
        const path = `/admin/orders/${id}/cash-collected`;
        const open = (await api.get(path, opts())).data.cash?.open ?? 1;
        return api.post(
          path,
          { amount, open, ...more },
          { headers: staff.headers, validateStatus: () => true },
        );
      };
      const cashRows = async () =>
        (
          (await api.get("/admin/cod-cash", opts())).data.orders as {
            order_id: string;
            amount: number | null;
          }[]
        ).map((r) => [r.order_id, r.amount]);
      const bringBack = async (id: string, quantity: number) => {
        const r = await beginReturn(id, quantity);
        await post(`/admin/returns/${r.id}/request`);
        await receive(r);
      };
      const credit = (id: string, amount: number) =>
        post(`/admin/orders/${id}/credit-lines`, {
          amount,
          reference: "goodwill",
          reference_id: "test",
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

      const received = (id: string, action = "payment.cash_choice") =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action, entity_id: id });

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

      const paidLess = async (id: string) =>
        (
          (await api.get("/admin/cod-cash", opts())).data.paid_less as {
            order_id: string;
            to_collect: number;
            paid: number;
          }[]
        )
          .filter((r) => r.order_id === id)
          .map((r) => [r.to_collect, r.paid]);

      const lessRow = async (id: string) =>
        (
          (await api.get("/admin/cod-cash", opts())).data.paid_less as {
            order_id: string;
            payment_id: string;
            late: number;
            recorded: number;
          }[]
        ).find((r) => r.order_id === id)!;
      /** Money that came in after staff said that the customer paid less (issue 1965). */
      const later = async (id: string, amount: unknown, missing: number, staff = owner) => {
        const { payment_id, recorded } = await lessRow(id);
        return api.post(
          `/admin/orders/${id}/late-cash`,
          { payment_id, amount, missing, recorded },
          { headers: staff.headers, validateStatus: () => true },
        );
      };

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

      const next = async (id: string) =>
        (await api.get(`/admin/orders/${id}/cash-collected`, opts())).data.cash;
      /** A parcel with 10,080 to collect; one more piece is added on the way, for a second parcel. */
      const twoParcels = async () => {
        const id = await newOrder(2);
        const first = await pack(id, 2);
        await first.ship();
        await edit(id, 3);
        await first.deliver();
        const second = await pack(id, 1);
        return { id, second };
      };

      it.each([0, 1, 5])(
        "the first parcel's cash pressed twice from one page, the order's booking fails %i times: once",
        async (times) => {
          const container = getContainer();
          const id = await newOrder(2);
          expect((await advance(id, 80)).status).toBe(200);
          const first = await pack(id, 2);
          await first.ship();
          await edit(id, 4);
          await first.deliver();
          // Another parcel is packed: both parts are 10,000, so only `open` tells them apart.
          await pack(id, 2);
          const { open, record } = await next(id);
          expect([open, record.amount]).toEqual([20000, 10000]);
          const payment = await openPayment(id);
          const press = () =>
            send(`/admin/orders/${id}/cash-collected`, { amount: record.amount, open });
          const book = jest.spyOn(container.resolve(Modules.ORDER), "addOrderTransactions");
          for (let i = 0; i < times; i++) {
            book.mockRejectedValueOnce(new Error("test failure"));
          }
          expect((await press()).status).toBe(200);
          book.mockRestore();
          const again = await press();
          expect([again.status, again.data.code]).toEqual([409, "cash_changed"]);
          // Nor a part of what is open with Medusa's own route.
          const part = await send(`/admin/payments/${payment}/capture`, { amount: 9999 });
          expect([part.status, part.data.code]).toEqual([409, "not_delivered"]);
          expect(await money(id)).toEqual({
            owed: 10000,
            open: [10000],
            recorded: 10080,
            waiting: 0,
          });
        },
      );

      it("a second parcel left later: its cash stays open until staff say what came in", async () => {
        const { id, second } = await twoParcels();
        expect(await next(id)).toMatchObject({ record: { kind: "first", amount: 10080 } });
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 5000 } });
        // Nothing is owed any more, but the second parcel is out with cash: no choice yet.
        await credit(id, 5000);
        const open = { owed: 0, open: [5000], recorded: 10080, waiting: 0 };
        expect(await money(id)).toEqual(open);
        expect(await next(id)).toMatchObject({ waiting: true });
        for (const amount of [0, 5000]) expect((await collected(id, amount)).status).toBe(409);
        expect((await capture(id)).status).toBe(409);
        await second.deliver();
        expect(await money(id)).toEqual(open);
        expect(await cashRows()).toEqual([[id, null]]);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: false });
        expect((await collected(id, 5000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 15080, waiting: 0 });
      });

      it("the first parcel is cancelled: cash is recorded only after the parcel that collects it", async () => {
        const id = await newOrder(2);
        const first = await pack(id, 1);
        const second = await pack(id, 1);
        await second.ship();
        await first.cancel();
        await second.deliver();
        const refused = async () => {
          const { status, data } = await capture(id, 10080);
          return [status, data.code];
        };
        expect(await refused()).toEqual([409, "not_delivered"]);
        expect((await advance(id, 1000)).status).toBe(200);
        const third = await pack(id, 1);
        await third.ship();
        expect(await refused()).toEqual([409, "not_delivered"]);
        await third.deliver();
        expect((await capture(id, 9080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });

      it("a second parcel that is lost is closed: what it was to collect is not open any more (#1965, #2100)", async () => {
        const { id, second } = await twoParcels();
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        await credit(id, 5000);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: true });
        await post(`/admin/orders/${id}/fulfillments/${second.id}/not-arrived`, {
          result: "lost",
          note: "The courier cannot find it",
        });
        // The first parcel's cash is recorded and this one brought nothing: staff have nothing to choose.
        expect(await next(id)).toBeNull();
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
      });

      it("a second parcel sent by hand that never arrives: the Owner chooses in spite of it", async () => {
        const { id, second } = await twoParcels();
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        await credit(id, 5000);
        // Medusa has no way back for a parcel that was marked as shipped.
        expect((await second.cancel()).status).toBe(400);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: true });
        const lost = (staff: typeof owner, amount: number) =>
          collected(id, amount, staff, { parcel_lost: true });
        for (const role of ["manager", "accounts"]) {
          expect((await lost(await staffUser(getContainer(), role), 0)).status).toBe(403);
        }
        expect((await money(id)).open).toEqual([5000]);
        expect((await lost(owner, 0)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 10080, waiting: 0 });
        expect((await received(id)).map((e) => [e.before, e.after, e.actor_user_id])).toEqual([
          [
            { to_collect: 5000, owed: 0 },
            { customer_paid: 0, parcel_not_delivered: true },
            owner.user.id,
          ],
        ]);
        expect(await paidLess(id)).toEqual([[5000, 0]]);
        expect(await cashRows()).toEqual([]);
        // It arrives after all: nothing is open for it, so it is recorded as later money.
        await second.deliver();
        expect(await next(id)).toBeNull();
        expect((await lost(owner, 5000)).status).toBe(409);
        expect((await later(id, 5000, 5000)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 15080, waiting: 0 });
        expect(await lessRow(id)).toMatchObject({ to_collect: 5000, paid: 0, late: 5000 });
      });

      it("the first parcel's cash recorded, the second delivered, then a return: 5,000 stays open", async () => {
        const { id, second } = await twoParcels();
        expect((await collected(id, 10080)).status).toBe(200);
        await second.ship();
        await second.deliver();
        await bringBack(id, 1);
        expect(await money(id)).toEqual({ owed: 0, open: [5000], recorded: 10080, waiting: 0 });
        expect(await cashRows()).toEqual([[id, null]]);
        expect(await next(id)).toMatchObject({ open: 5000, owed: 0, waiting: false });
      });

      it("the same after a return, with the first parcel's cash not recorded yet", async () => {
        const { id, second } = await twoParcels();
        await second.ship();
        await second.deliver();
        // Both couriers' cash: 15,080, not only what the first parcel was sent to collect.
        expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 15080 } });
        await bringBack(id, 1);
        expect(await money(id)).toEqual({ owed: 10080, open: [15080], recorded: 0, waiting: 0 });
        expect(await cashRows()).toEqual([[id, null]]);
        expect((await collected(id, 15080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: -5000, open: [], recorded: 15080, waiting: 0 });
      });

      /** Booked with a courier's API to collect 10,080, as the connector saves it. */
      const booking = (parcel: string, status: string) =>
        getContainer()
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(parcel, {
            metadata: {
              cod_amount: 10080,
              courier_booking: {
                courier: "pathao",
                consignment_id: "C1",
                tracking_number: "C1",
                status,
                status_at: new Date().toISOString(),
              },
            },
          });

      it("a booking cancelled before the parcel left by hand: a credit on the way asks staff", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await booking(parcel.id, "packed");
        await booking(parcel.id, "cancelled");
        await parcel.ship();
        await credit(id, 5000);
        const down = { owed: 5080, open: [10080], recorded: 0, waiting: 0 };
        expect(await money(id)).toEqual(down);
        await parcel.deliver();
        expect(await cashRows()).toEqual([[id, null]]);
        expect(await next(id)).toMatchObject({ open: 10080, owed: 5080, waiting: false });
        expect((await capture(id, 5080)).status).toBe(409);
        expect(await money(id)).toEqual(down);
        expect((await collected(id, 5080)).status).toBe(200);
        expect(await paidLess(id)).toEqual([[10080, 5080]]);
      });

      it("the same with a higher total on the way: what the parcel collected first", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await booking(parcel.id, "packed");
        await booking(parcel.id, "cancelled");
        await parcel.ship();
        await edit(id, 3);
        await parcel.deliver();
        expect(await next(id)).toMatchObject({ record: { kind: "first", amount: 10080 } });
        expect((await collected(id, 10080)).status).toBe(200);
        expect(await next(id)).toMatchObject({ record: { kind: "ahead", amount: 5000 } });
      });

      it("a higher total while booked, cancelled there, then sent by hand: it goes out with the new amount", async () => {
        const id = await newOrder(2);
        const parcel = await pack(id, 2);
        await booking(parcel.id, "packed");
        await edit(id, 3);
        await booking(parcel.id, "cancelled");
        await parcel.ship();
        expect((await parcelCash(id)).parcels).toMatchObject([{ cod_amount: 15080, sent: 15080 }]);
        await parcel.deliver();
        expect(await cashRows()).toEqual([[id, 15080]]);
        expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 15080 } });
        expect((await capture(id, 15080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 15080, waiting: 0 });
      });

      it("a cancelled parcel packed again: all that the new one collected is recorded at once", async () => {
        const id = await newOrder(2);
        const first = await pack(id, 2);
        await booking(first.id, "packed");
        await edit(id, 3);
        await booking(first.id, "cancelled");
        expect((await first.cancel()).status).toBe(200);
        const again = await pack(id, 3);
        await again.ship();
        await again.deliver();
        expect(await next(id)).toMatchObject({ record: { kind: "all", amount: 15080 } });
        expect((await capture(id, 15080)).status).toBe(200);
        expect(await money(id)).toEqual({ owed: 0, open: [], recorded: 15080, waiting: 0 });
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

      /** Staff accept an exchange of `quantity` units for as many at another price. */
      const exchange = async (
        id: string,
        quantity: number,
        unit_price: number,
        delivery = 0,
        line?: string,
      ) => {
        // The oldest line first: the ids are made in order.
        const lines = async () =>
          (
            await graph<{ items: { id: string; variant_id: string }[] }>(
              ["items.id", "items.variant_id"],
              id,
            )
          ).items.sort((a, b) => (a.id < b.id ? -1 : 1));
        const all = await lines();
        const old = line ? all.find((l) => l.id === line) : all[0];
        const change = (await post("/admin/exchanges", { order_id: id })).exchange.id as string;
        const items = [{ id: old!.id, quantity }];
        const { return: back } = await post(`/admin/exchanges/${change}/inbound/items`, { items });
        await post(`/admin/exchanges/${change}/outbound/items`, {
          items: [{ variant_id: old!.variant_id, quantity, unit_price }],
        });
        if (delivery) {
          const options = await getContainer()
            .resolve(Modules.FULFILLMENT)
            .listShippingOptions({}, { relations: ["type"] });
          await post(`/admin/exchanges/${change}/outbound/shipping-method`, {
            shipping_option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id,
            custom_amount: delivery,
          });
        }
        await post(`/admin/exchanges/${change}/request`);
        const added = (await lines()).at(-1)!.id;
        return { change, back: { id: back.id as string, items }, added };
      };
      const packLine = async (id: string, line: string, quantity: number) => {
        await post(`/admin/orders/${id}/fulfillments`, { items: [{ id: line, quantity }] });
        const { fulfillments } = await graph<{
          fulfillments: { id: string; created_at: string }[];
        }>(["fulfillments.id", "fulfillments.created_at"], id);
        return fulfillments.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0]!
          .id;
      };
      const cashOf = async (id: string, parcel: string) => {
        const { parcels } = (await api.get(`/admin/orders/${id}/parcel-cash`, opts())).data;
        return (parcels as { id: string; cod_amount: number | null }[]).find(
          (p) => p.id === parcel,
        )!.cod_amount;
      };
      /** An order of `quantity` units, delivered and paid: in advance, or at the door. */
      const paidOrder = async (when: "before" | "after", quantity: number) => {
        const id = await newOrder(quantity);
        if (when === "before") expect((await advance(id)).status).toBe(200);
        const parcel = await pack(id, quantity);
        await parcel.ship();
        await parcel.deliver();
        if (when === "after") expect((await capture(id)).status).toBe(200);
        expect(await money(id)).toMatchObject({ owed: 0, open: [] });
        return id;
      };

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

      const shipLine = (id: string, parcel: string, line: string) =>
        post(`/admin/orders/${id}/fulfillments/${parcel}/shipments`, {
          items: [{ id: line, quantity: 1 }],
          labels: [{ tracking_number: "TRACK-002", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });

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

      describe("a credit while a dearer replacement is out with 2,000 that it never brings (#2100)", () => {
        let courier: ReturnType<typeof installFakeCourier>;
        beforeEach(async () => {
          courier = installFakeCourier();
          const connector = CONNECTORS[FAKE_COURIER]!;
          const { settings, secrets } = prepareValues(FAKE_COURIER, connector, FAKE_VALUES);
          await updateConnectorWorkflow(getContainer()).run({
            input: { slug: FAKE_COURIER, actor: { user_id: null, role: null }, settings, secrets },
          });
        });
        afterEach(() => courier.remove());

        /** The first parcel's cash is recorded; the replacement is booked, and then a credit is added. */
        const start = async (off: number, shipped: boolean) => {
          const id = await paidOrder("after", 1);
          const x = await exchange(id, 1, 7000);
          const parcel = await packLine(id, x.added, 1);
          const save = (status: string) =>
            getContainer()
              .resolve(Modules.FULFILLMENT)
              .updateFulfillment(parcel, {
                metadata: {
                  cod_amount: 2000,
                  courier_booking: {
                    courier: FAKE_COURIER,
                    consignment_id: "C2",
                    tracking_number: "TRACK-002", // as in shipLine
                    status,
                    booked_at: "2026-12-01T05:00:00.000Z",
                    status_at: "2026-12-01T05:00:00.000Z",
                  },
                },
              });
          await save("packed");
          if (shipped) await shipLine(id, parcel, x.added);
          await credit(id, off);
          expect(await next(id)).toMatchObject({ open: 2000, owed: 2000 - off, waiting: true });
          return { id, parcel, added: x.added, save };
        };
        const refusedAll = async (id: string, off: number) => {
          for (const amount of [2000, 2000 - off]) {
            expect(refusedAs(await collected(id, amount))).toEqual([409, "not_delivered"]);
          }
          expect(await money(id)).toMatchObject({ recorded: 5080 });
        };
        /** Only what is owed is open now, and that is what the next parcel collects. */
        const lowered = async (id: string, off: number, list: object[] = []) => {
          const left = 2000 - off;
          expect(await money(id)).toMatchObject({ open: left ? [left] : [], recorded: 5080 });
          expect(await paidLess(id)).toEqual([]);
          expect(await cashRows()).toEqual(list);
          if (left) {
            expect(await next(id)).toMatchObject({
              open: left,
              owed: left,
              record: { kind: "ahead", amount: left },
              waiting: false,
            });
            await refusedAll(id, off);
          } else {
            expect(await next(id)).toBeNull();
            expect(refusedAs(await collected(id, 2000))).toEqual([409, "cash_changed"]);
          }
        };
        const notArrived = (id: string, parcel: string, body: object) =>
          post(`/admin/orders/${id}/fulfillments/${parcel}/not-arrived`, body);

        it.each([500, 2000])(
          "coming back, credit %s: nothing to record; closed, only what is owed is open",
          async (off) => {
            const { id, parcel, added, save } = await start(off, true);
            await save("returning");
            await refusedAll(id, off);
            expect(await next(id)).toMatchObject({
              open: 2000,
              record: { kind: "ahead", amount: 2000 - off },
              waiting: false,
            });
            await notArrived(id, parcel, { result: "came_back", sellable: true });
            await lowered(id, off);
            // The next parcel collects it, and then it can be recorded.
            const again = await packLine(id, added, 1);
            await shipLine(id, again, added);
            await post(`/admin/orders/${id}/fulfillments/${again}/mark-as-delivered`);
            if (off < 2000) expect((await collected(id, 2000 - off)).status).toBe(200);
            expect(await money(id)).toMatchObject({ open: [], recorded: 7080 - off });
          },
        );

        it.each([
          [500, false],
          [2000, false],
          [500, true],
        ] as const)(
          "credit %s, the booking is cancelled at the courier (parcel sent: %s): only what is owed is open",
          async (off, shipped) => {
            const { id, parcel } = await start(off, shipped);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/courier-booking/cancel`, {
              reason: "Customer changed mind",
            });
            // Still in the shop: as never booked. Cancelled after it left: the cash list says "Check".
            await lowered(id, off, shipped ? [[id, null]] : []);
          },
        );

        it("the booking is cancelled, but lowering fails: the answer stands and the owner gets the alert", async () => {
          const { id, parcel } = await start(500, false);
          const locking = getContainer().resolve(Modules.LOCKING);
          const execute = locking.execute.bind(locking);
          jest.spyOn(locking, "execute").mockImplementation((async (...args) => {
            if (args[0] === orderMetadataLockKey(id)) throw new Error("test failure");
            return execute(...args);
          }) as typeof locking.execute);
          const error = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          await cancelAtCourier(id, parcel);
          expect(jobAlerts(error)).toEqual([
            `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=${id}`,
          ]);
          expect(await money(id)).toMatchObject({ open: [2000], recorded: 5080 });
        });

        const dueEntries = async (id: string) =>
          (await audits(id))
            .sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at))
            .map((e) => [e.before, e.after, e.actor_user_id]);
        const jobAlerts = (error: jest.SpyInstance) =>
          error.mock.calls
            .map(([line]) => String(line))
            .filter((line) => line.includes("[jobs] ALERT"));
        const cancelAtCourier = (id: string, parcel: string) =>
          post(`/admin/orders/${id}/fulfillments/${parcel}/courier-booking/cancel`, {
            reason: "Customer changed mind",
          });

        it("coming back, and an advance lowers the open cash: the old amount is in the activity log", async () => {
          const { id, save } = await start(500, true);
          await save("returning");
          const known = (await audits(id)).length;
          const accounts = await staffUser(getContainer(), "accounts");
          expect((await advance(id, 1, accounts)).status).toBe(200);
          expect(await money(id)).toMatchObject({ open: [1499], recorded: 5081 });
          const entries = await dueEntries(id);
          expect(entries).toHaveLength(known + 1);
          // owed: on Medusa's balance less the old product, which is still coming back.
          expect(entries.at(-1)).toEqual([
            { owed: 1500, open: 2000 },
            { owed: 1500, open: 1500 },
            accounts.user.id,
          ]);
          // Nothing else changed the amount: no second entry.
          expect((await advance(id, 1, accounts)).status).toBe(200);
          expect(await audits(id)).toHaveLength(known + 1);
        });

        it.each(["updatePaymentSession", "cancelPayment"] as const)(
          "the advance stops half way at %s: alert, the log keeps the amount of before, and a second try works",
          async (step) => {
            const { id, save } = await start(500, true);
            await save("returning");
            const error = jest.spyOn(
              getContainer().resolve(ContainerRegistrationKeys.LOGGER),
              "error",
            );
            const stop = jest
              .spyOn(getContainer().resolve(Modules.PAYMENT), step)
              .mockRejectedValue(new Error("test failure"));
            expect((await advance(id, 1)).status).toBe(500);
            stop.mockRestore();
            const both = await money(id);
            expect([both.open.sort(), both.recorded]).toEqual([[1500, 2000], 5080]);
            expect(jobAlerts(error)).toEqual([
              `[jobs] ALERT cash payment not opened after an order change: ids=${id}`,
            ]);
            expect((await dueEntries(id)).at(-1)).toEqual([
              { owed: 1500, open: 2000 },
              { owed: 1500, open: 3500, failed: true },
              owner.user.id,
            ]);
            expect((await advance(id, 1)).status).toBe(200);
            expect(await money(id)).toMatchObject({ open: [1499], recorded: 5081 });
          },
        );

        it.each([
          ["as much as the first parcel brought", 10080, 5080],
          ["less than it", 7000, 2000],
        ])(
          "a replacement that is to collect %s, which is recorded: the label and the courier get its amount",
          async (_, price, due) => {
            const id = await paidOrder("after", 1);
            const x = await exchange(id, 1, price);
            const parcel = await packLine(id, x.added, 1);
            expect(await cashOf(id, parcel)).toBe(due);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/courier-booking`, {
              courier: FAKE_COURIER,
            });
            expect(courier.parcels.map((p) => p.cod_amount)).toEqual([due]);
            expect(await cashOf(id, parcel)).toBe(due);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
            // Two parcels brought cash: the order's page says how much to record.
            expect(await cashRows()).toEqual([[id, null]]);
            expect((await collected(id, due)).status).toBe(200);
            expect(await money(id)).toMatchObject({ open: [], recorded: 5080 + due });
          },
        );

        /** What the label, the order page and Shipments say about this parcel; the invoice names no sum. */
        const saidOf = async (id: string, parcel: string) => {
          const container = getContainer();
          const { labels } = await buildLabels(container, [id], "en", () => true);
          const { rows } = await loadShipments(container, {});
          const exchanges = await orderExchanges(container, [id]);
          return {
            label: labels.find((l) => l.fulfillment_id === parcel)!.cod_amount,
            page: await cashOf(id, parcel),
            shipments: rows.find((r) => r.id === parcel)!.cod_amount,
            invoice: (await exchangeMoneyOf(container, exchanges)).get(id),
          };
        };
        /** Booked alone, or with others. */
        const bookWith = async (how: "single" | "bulk", order_id: string, parcel: string) => {
          if (how === "single") {
            await post(`/admin/orders/${order_id}/fulfillments/${parcel}/courier-booking`, {
              courier: FAKE_COURIER,
            });
          } else {
            const { results } = await post("/admin/courier-bookings", {
              courier: FAKE_COURIER,
              parcels: [{ order_id, fulfillment_id: parcel }],
            });
            expect(results).toMatchObject([{ fulfillment_id: parcel, ok: true }]);
          }
        };
        /** Delivered with 5,080 to collect; the customer got a credit and paid only `paid`. */
        const paidOnly = async (paid: number) => {
          const id = await newOrder(1);
          const first = await pack(id, 1);
          await first.ship();
          await first.deliver();
          await credit(id, 5080 - paid);
          expect((await collected(id, paid)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 0, open: [], recorded: paid });
          return id;
        };

        it.each([
          [4580, "single"],
          [4580, "bulk"],
          [0, "single"],
          [0, "bulk"],
        ] as const)(
          "the customer paid only %s of 5,080, and the replacement is to collect 5,080 (%s booking): it gets that amount",
          async (paid, how) => {
            const id = await paidOnly(paid);
            const x = await exchange(id, 1, 10080);
            expect(await money(id)).toMatchObject({ open: [5080] });
            const parcel = await packLine(id, x.added, 1);
            const all = { label: 5080, page: 5080, shipments: 5080, invoice: null };
            expect(await saidOf(id, parcel)).toEqual(all);
            await bookWith(how, id, parcel);
            expect(courier.parcels.map((p) => p.cod_amount)).toEqual([5080]);
            expect(await saidOf(id, parcel)).toEqual(all);
          },
        );

        it("the same, sent or handed over by our own people: the amount is saved with the parcel", async () => {
          for (const ship of [true, false]) {
            const id = await paidOnly(4580);
            const x = await exchange(id, 1, 10080);
            const parcel = await packLine(id, x.added, 1);
            if (ship) await shipLine(id, parcel, x.added);
            await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
            const f = await getContainer().resolve(Modules.FULFILLMENT).retrieveFulfillment(parcel);
            expect(f.metadata).toMatchObject({ cod_amount: 5080 });
          }
        });

        it("the customer paid less, then another unit is added: its parcel collects that, and its email says so", async () => {
          const id = await paidOnly(4580);
          await edit(id, 2);
          const parcel = await pack(id, 1);
          expect(await saidOf(id, parcel.id)).toMatchObject({ label: 5000, page: 5000 });
          const ref = { order_id: id, fulfillment_id: parcel.id };
          const email = await emailDataFor(getContainer(), ref, "order-delivery-failed");
          expect(email.parcel).toMatchObject({ n: 2, count: 2, cod_amount: 5000 });
        });

        it("a booking is cancelled before the parcel left: the order page and Shipments say the same", async () => {
          const { id, parcel } = await start(500, false);
          const both = async () => {
            const { parcels } = (await api.get(`/admin/orders/${id}/parcel-events`, opts())).data;
            const { rows } = await loadShipments(getContainer(), {});
            return [
              parcels.find((p: { id: string }) => p.id === parcel).current?.status ?? null,
              rows.find((r) => r.id === parcel)!.status,
            ];
          };
          expect(await both()).toEqual(["packed", "packed"]);
          await cancelAtCourier(id, parcel);
          expect(await both()).toEqual([null, null]);
        });

        it("a parcel went out with 0 by mistake: the first amount is never offered or recorded again", async () => {
          const id = await paidOrder("after", 1);
          const x = await exchange(id, 1, 10080);
          const parcel = await packLine(id, x.added, 1);
          await getContainer()
            .resolve(Modules.FULFILLMENT)
            .updateFulfillment(parcel, { metadata: { cod_amount: 0 } });
          await shipLine(id, parcel, x.added);
          const batch = async () =>
            (await post("/admin/cod-cash", { orders: [{ order_id: id, amount: 5080 }] })).results;
          const unsure = async () => {
            expect(await cashRows()).toEqual([[id, null]]);
            expect(await batch()).toMatchObject([{ order_id: id, result: "check" }]);
            expect(await money(id)).toMatchObject({ open: [5080], recorded: 5080 });
          };
          await unsure();
          await post(`/admin/orders/${id}/fulfillments/${parcel}/mark-as-delivered`);
          await unsure();
          // Staff who know that this money came in record it on the order's page.
          expect((await collected(id, 5080)).status).toBe(200);
          expect(await money(id)).toMatchObject({ open: [], recorded: 10160 });
          expect(await cashRows()).toEqual([]);
        });

        it("the design doc's query lists the orders whose replacement went out with 0 by mistake", async () => {
          const doc = readFileSync(
            join(__dirname, "../../../../docs/architecture/cod-open-payment.md"),
            "utf8",
          );
          const query = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)]
            .map((q) => q[1]!)
            .find((q) => q.includes("sent_with_0_at"))!;
          const fulfillments = getContainer().resolve(Modules.FULFILLMENT);
          const replaced = async (id: string, price: number, saved?: number) => {
            const { added } = await exchange(id, 1, price);
            const parcel = await packLine(id, added, 1);
            if (saved === undefined) return;
            await fulfillments.updateFulfillment(parcel, { metadata: { cod_amount: saved } });
            await shipLine(id, parcel, added);
          };
          const open = await paidOrder("after", 1);
          await replaced(open, 10080, 0);
          const less = await paidOnly(4580);
          await replaced(less, 10080, 0);
          const twice = await paidOrder("after", 1);
          await replaced(twice, 10080, 0);
          expect((await collected(twice, 5080)).status).toBe(200);

          // Not listed: one at the same price, one that left with its amount, one still in the shop, and a
          // first parcel whose cash is not recorded or without a saved amount.
          await replaced(await paidOrder("after", 1), 5000, 0);
          await replaced(await paidOrder("after", 1), 10080, 5080);
          await replaced(await paidOrder("after", 1), 10080);
          for (const saved of [true, false]) {
            const id = await newOrder(1);
            const first = await pack(id, 1);
            await first.ship();
            await first.deliver();
            if (!saved) {
              await fulfillments.updateFulfillment(first.id, { metadata: { cod_amount: null } });
              expect((await capture(id)).status).toBe(200);
            }
            await replaced(id, 10080, 0);
          }

          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const { rows } = (await pg.raw(query)) as { rows: Record<string, unknown>[] };
          expect(
            rows.map((r) => [
              Number(r.first_parcel_brought),
              Number(r.still_open),
              Number(r.recorded_after_it_left),
            ]),
          ).toEqual([
            [5080, 5080, 0],
            [5080, 5080, 0],
            [5080, 0, 5080],
          ]);
        });

        it("the first parcel's cash is not recorded yet: the replacement never collects it again", async () => {
          const id = await newOrder(1);
          const first = await pack(id, 1);
          await first.ship();
          await first.deliver();
          const same = await exchange(id, 1, 5000);
          const parcel = await packLine(id, same.added, 1);
          // 5,080 is open, and the first parcel's courier has it.
          expect(await cashOf(id, parcel)).toBe(0);
          expect((await collected(id, 5080)).status).toBe(200);
          expect(await cashOf(id, parcel)).toBe(0);

          const other = await newOrder(1);
          const sent = await pack(other, 1);
          await sent.ship();
          await sent.deliver();
          const dearer = await exchange(other, 1, 10080);
          const next_ = await packLine(other, dearer.added, 1);
          expect(await cashOf(other, next_)).toBeNull();
          const res = await send(`/admin/orders/${other}/fulfillments/${next_}/courier-booking`, {
            courier: FAKE_COURIER,
          });
          expect(res.status).toBe(400);
          expect(courier.parcels).toEqual([]);
        });

        it("the same with the only parcel, before any delivery", async () => {
          const id = await newOrder(2);
          const parcel = await pack(id, 2);
          await parcel.ship();
          await credit(id, 500);
          await booking(parcel.id, "returning");
          expect(await money(id)).toMatchObject({ owed: 9580, open: [10080] });
          expect((await advance(id, 1)).status).toBe(200);
          expect(await money(id)).toMatchObject({ owed: 9579, open: [9579], recorded: 1 });
          expect(await dueEntries(id)).toEqual([
            [{ owed: 9580, open: 10080 }, { owed: 9580, open: 9580 }, owner.user.id],
          ]);
        });

        it("all goods came back while the parcel with the cash is coming back: no delivery charge to give up", async () => {
          const id = await newOrder(2);
          const first = await pack(id, 1);
          const second = await pack(id, 1);
          await second.ship(); // collects nothing
          await second.deliver();
          await first.ship();
          await bringBack(id, 2);
          await booking(first.id, "returning");
          const was = await money(id);
          expect(await next(id)).toMatchObject({ open: 10080, owed: 80, give_up: null });
          const body = { amount: 80, note: "Customer refused it" };
          expect(refusedAs(await send(`/admin/orders/${id}/give-up-delivery`, body))[0]).toBe(409);
          expect(await money(id)).toEqual(was);
          const { credit_lines } = await graph<{ credit_lines: object[] }>(["credit_lines.id"], id);
          expect(credit_lines).toEqual([]);
          const given = await getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "payment.delivery_given_up", entity_id: id });
          expect(given).toEqual([]);
        });

        it("the old payment cannot be closed: alert, and the log keeps the amount of before", async () => {
          const { id, parcel } = await start(500, false);
          const error = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          const close = jest
            .spyOn(getContainer().resolve(Modules.PAYMENT), "updatePaymentSession")
            .mockRejectedValue(new Error("test failure"));
          await cancelAtCourier(id, parcel);
          close.mockRestore();
          expect((await money(id)).open.sort()).toEqual([1500, 2000]);
          expect(jobAlerts(error)).toContain(
            `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=${id}`,
          );
          expect((await dueEntries(id)).at(-1)).toMatchObject([
            { owed: 1500, open: 2000 },
            { owed: 1500, open: 3500, failed: true },
            owner.user.id,
          ]);
        });

        it("an online payment has no result yet, so nothing is lowered: the owner gets the alert", async () => {
          const { id, parcel } = await start(500, false);
          await besideBkash(id, "open");
          const error = jest.spyOn(
            getContainer().resolve(ContainerRegistrationKeys.LOGGER),
            "error",
          );
          await cancelAtCourier(id, parcel);
          expect(jobAlerts(error)).toEqual([
            `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=${id}`,
          ]);
          expect(await money(id)).toMatchObject({ recorded: 5080 });
        });

        it.each([500, 2000])("lost, credit %s: the same", async (off) => {
          const { id, parcel, save } = await start(off, true);
          await save("returning");
          await notArrived(id, parcel, { result: "lost", note: "The courier cannot find it" });
          await lowered(id, off);
        });
      });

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

      // Money before the delivery: only as an advance (issue 1921).
      const advanceOf = async (id: string) =>
        (await api.get(`/admin/orders/${id}/advance`, opts())).data.advance;
      const advances = (id: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "payment.advance_received", entity_id: id });
      const refusedAs = (res: { status: number; data: { code?: string } }) => [
        res.status,
        res.data.code,
      ];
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

      const setPayment = (id: string, set: string) =>
        getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw(`update payment set ${set} where id = ?`, [id]);
      /** Also waits for what the shop does by itself after this event. */
      const heard = async (event: string, job: () => Promise<unknown>) => {
        const bus = getContainer().resolve(Modules.EVENT_BUS);
        const done = TestEventUtils.waitSubscribersExecution(event, bus as never);
        done.catch(() => undefined); // when the job fails, the event never comes
        await job();
        await done;
      };

      /** A bKash payment of 2,000 beside the cash one, as a row only: no gateway is asked. */
      const besideBkash = async (id: string, state: "captured" | "cancelled" | "open") => {
        const module = getContainer().resolve(Modules.PAYMENT);
        const { result } = await createOrderPaymentCollectionWorkflow(getContainer()).run({
          input: { order_id: id, amount: 2000 },
        });
        const session = await module.createPaymentSession(result[0]!.id, {
          provider_id: SHOWROOM_PROVIDER,
          amount: 2000,
          currency_code: "bdt",
          data: {},
        });
        const { id: payment } = (await module.authorizePaymentSession(session.id, {}))!;
        if (state === "captured") {
          await heard("payment.captured", () =>
            capturePaymentWorkflow(getContainer()).run({ input: { payment_id: payment } }),
          );
        }
        if (state === "cancelled") await module.cancelPayment(payment);
        await setPayment(payment, `provider_id = 'pp_bkash_default'`);
        if (state === "captured") {
          // Heard above while the row still said "showroom".
          const event = { name: "payment.captured", data: { id: payment } };
          await openCashBesideOnline({ event, container: getContainer() } as never);
        }
        return payment;
      };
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
