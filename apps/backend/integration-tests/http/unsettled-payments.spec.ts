import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createApiKeysWorkflow,
  createOrderPaymentCollectionWorkflow,
  processPaymentWorkflow,
} from "@medusajs/medusa/core-flows";
import { recordAudit } from "../../src/lib/audit/record";
import { fakeCouriers, STEADFAST_VALUES } from "../../src/lib/courier-api/__tests__/fixtures";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { tellRefundNeeded } from "../../src/lib/payments/refund-needed";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { moneyOfOrder, refundOpen } from "../../src/lib/erase-refusals";
import { orderMetadataLockKey } from "../../src/lib/order-metadata";
import {
  CHECKOUT_RUNNING,
  PAID_WITHOUT_ORDER,
  PAYMENT_IN_PROGRESS,
} from "../../src/lib/personal-data";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { recordAdvance } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { withConnectionsLeft } from "../helpers/connections";
import { eraseCustomer, readOpenPoints } from "../helpers/erase";
import { gatewayCart, orderPayments } from "../helpers/gateway-cart";
import { pdfText } from "../helpers/pdf-text";
import { mockSslcommerz, SSL_KEYS } from "../helpers/sslcommerz-mock";
import { staffUser } from "../helpers/staff";

/* eslint-disable @typescript-eslint/no-explicit-any */
jest.setTimeout(300 * 1000);

// Online money that no order counts (issue 518): the box on the order queue page, with the mock
// SSLCOMMERZ and fake couriers on this machine. No request leaves the test.

const PROVIDER = "pp_sslcommerz_default";
const REFUND_API = "merchantTransIDvalidationAPI.php";
const [client] = loadAllClients();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const realFetch = global.fetch;

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("online payments that no order counts", () => {
      let ssl: Awaited<ReturnType<typeof mockSslcommerz>>;
      let container: MedusaContainer;
      let owner: { authorization: string };

      beforeEach(async () => {
        container = getContainer();
        ssl = await mockSslcommerz();
        resetRateLimits();
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        await seedStore(container, client!);
        // Refunds through the API are on: the box must still never use it.
        await api.post(
          "/admin/integrations/sslcommerz",
          { values: { enabled: "on", mode: "sandbox", ...SSL_KEYS, refund_api: "on" } },
          { headers: owner },
        );
      });
      afterEach(async () => {
        await ssl.close();
        jest.restoreAllMocks();
      });

      const sql = async (query: string, bindings: unknown[] = []) => {
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (q: string, b: unknown[]) => Promise<{ rows: Record<string, any>[] }>;
        };
        return (await pg.raw(query, bindings)).rows;
      };
      /** The staff list's own saves work with the connection they keep and one more. */
      const post = (path: string, body: object = {}, headers: object = owner): Promise<any> => {
        const send = () => api.post(path, body, { headers, validateStatus: () => true });
        return path.startsWith("/admin/unsettled-payments")
          ? withConnectionsLeft(container, 2, send)
          : send();
      };
      const setQuantity = async (cartId: string, quantity: number) => {
        const [line] = await sql(
          `select id from cart_line_item where cart_id = ? and deleted_at is null`,
          [cartId],
        );
        const [key] = await sql(`select token from api_key where type = 'publishable' limit 1`);
        const res = await post(
          `/store/carts/${cartId}/line-items/${line!.id}`,
          { quantity },
          { "x-publishable-api-key": key!.token },
        );
        expect([res.status, res.data.message]).toEqual([200, undefined]);
      };
      const age = (id: string, minutes: number) =>
        sql(`update payment set captured_at = now() - make_interval(mins => ?::int) where id = ?`, [
          minutes,
          id,
        ]);
      /** What is left when the server stops after the money is taken: a payment, no order. */
      const taken = async (minutes = 20, quantity = 1) => {
        const cart = await gatewayCart(api, container);
        if (quantity > 1) await setQuantity(cart.cartId, quantity);
        await cart.startPayment(PROVIDER);
        const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
        ssl.attempt(ref, { status: "VALID", amount });
        const payment = await container
          .resolve(Modules.PAYMENT)
          .authorizePaymentSession(`payses_${ref}`, {});
        await age(payment!.id, minutes);
        return { cart, ref, id: payment!.id, total: Number(amount) };
      };
      /**
       * Paid online, no order, and ordered with cash on delivery. The shop itself prevents this since
       * issue 1887, so the payment is taken off the cart by hand: older carts can still be like it.
       * It is out of sight while the order is placed: with it the cart takes no order (issue 1999).
       */
      const paidTwice = async ({ paid = 1, ordered = 1 } = {}) => {
        const first = await taken(20, paid);
        await container.resolve(Modules.PAYMENT).deletePaymentSession(`payses_${first.ref}`);
        await sql(`update payment set deleted_at = now() where id = ?`, [first.id]);
        await setQuantity(first.cart.cartId, 3);
        await setQuantity(first.cart.cartId, ordered);
        const cod = await first.cart.startPayment(COD_PROVIDER);
        expect([cod.status, cod.data.message]).toEqual([200, undefined]);
        const { order } = await first.cart.complete();
        expect(order).toBeTruthy();
        await sql(`update payment set deleted_at = null where id = ?`, [first.id]);
        // Back in sight, its money counts again: Medusa works the status out when a payment changes.
        await sql(
          `update payment_collection pc
              set status = 'completed', captured_amount = p.amount, raw_captured_amount = p.raw_amount,
                  completed_at = now()
             from payment p
            where p.id = ? and pc.id = p.payment_collection_id and p.amount >= pc.amount`,
          [first.id],
        );
        return { ...first, orderId: order!.id };
      };
      /** An order paid with SSLCOMMERZ, as usual. */
      const paidOrder = async () => {
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        const ref = (await cart.session()).data.ref as string;
        ssl.attempt(ref, { status: "VALID", amount: cart.total });
        const { order } = await cart.complete();
        const [payment] = await orderPayments(container, order!.id);
        await age(payment.id, 60);
        return { id: payment.id as string, ref, orderId: order!.id, total: Number(cart.total) };
      };
      /** Staff whose role may refund and see orders, and is not the owner. */
      const refunder = async () => {
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const role = await rbac.createRoles({
          key: "refund_desk",
          name: { en: "Refund desk", bn: "রিফান্ড ডেস্ক" },
          description: { en: "Refunds", bn: "রিফান্ড" },
          is_default: true, // the shop's own roles never have the refund right (#287)
        });
        await rbac.createRolePermissions(
          ["orders.view", "refunds.create"].map((permission_key) => ({
            role_id: role.id,
            permission_key,
          })),
        );
        return staffUser(container, "refund_desk");
      };
      const unclearList = async () =>
        (await api.get("/admin/unsettled-payments", { headers: owner })).data.unclear_refunds;
      /** What the order's own books say was refunded, oldest first. */
      const booked = async (orderId: string) =>
        (
          await sql(
            `select amount::float as amount from order_transaction
              where order_id = ? and reference = 'refund' and deleted_at is null order by created_at, id`,
            [orderId],
          )
        ).map((t) => t.amount);
      const list = async (headers: object = owner) =>
        (await api.get("/admin/unsettled-payments", { headers })).data.payments;
      const sent = (id: string, amount: number, headers: object = owner, reference = "RF-123") =>
        post(
          `/admin/unsettled-payments/${id}/refund-sent`,
          { amount, refund_reference: reference },
          headers,
        );
      /** Runs `fn` while the database refuses every new row (or change) in `table`. */
      const whileBroken = async (table: string, write: string, fn: () => Promise<any>) => {
        await sql(
          `create or replace function test_refuse() returns trigger language plpgsql
             as $$ begin raise exception 'database gone'; end $$`,
        );
        await sql(
          `create trigger test_refuse before ${write} on "${table}" for each row execute function test_refuse()`,
        );
        try {
          return await fn();
        } finally {
          await sql(`drop trigger test_refuse on "${table}"`);
        }
      };
      const count = (id: string, headers: object = owner) =>
        post(`/admin/unsettled-payments/${id}/count`, {}, headers);
      const refunds = (id: string) =>
        sql(
          `select round(amount, 2)::text as amount, status, note, created_by from refund
            where payment_id = ? and deleted_at is null order by created_at`,
          [id],
        );
      const audits = (action: string) =>
        sql(`select entity_id, actor_user_id, after from audit_entry where action = ?`, [action]);
      const orderOf = async (cartId: string) =>
        (await sql(`select order_id from order_cart where cart_id = ?`, [cartId]))[0]?.order_id;
      const notify = (ref: string) =>
        api.post("/hooks/payment/sslcommerz_default", ssl.ipn(ref, "VALID"), {
          headers: { "content-type": "application/x-www-form-urlencoded" },
        });
      const due = async (orderId: string) => {
        const { data } = await container
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "order", fields: ["summary.*"], filters: { id: orderId } });
        return Number((data[0] as any).summary.pending_difference);
      };
      const pack = async (orderId: string) => {
        const { data } = await api.get(`/admin/orders/${orderId}?fields=*items`, {
          headers: owner,
        });
        const items = data.order.items.map((i: any) => ({ id: i.id, quantity: i.quantity }));
        expect((await post(`/admin/orders/${orderId}/fulfillments`, { items })).status).toBe(200);
        const [f] = await sql(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [orderId],
        );
        return f!.id as string;
      };
      const label = async (orderId: string) =>
        pdfText(
          (
            await api.get(`/admin/parcel-labels?order_ids=${orderId}`, {
              headers: owner,
              responseType: "arraybuffer",
            })
          ).data,
        ).replace(/\s+/g, " ");

      it("no order: listed after 15 minutes, until all of it is recorded as refunded", async () => {
        const { ref, id, total } = await taken(14);
        for (const provider of [PROVIDER, COD_PROVIDER]) {
          const other = await gatewayCart(api, container);
          await other.startPayment(provider);
          if (provider === PROVIDER) {
            const otherRef = (await other.session()).data.ref as string;
            ssl.attempt(otherRef, { status: "VALID", amount: other.total });
          }
          const { order } = await other.complete();
          const [payment] = await orderPayments(container, order!.id);
          await age(payment.id, 60);
          await sql(`update payment set captured_at = null where id = ? and provider_id = ?`, [
            payment.id,
            COD_PROVIDER,
          ]);
        }
        expect(await list()).toEqual([]);
        await age(id, 16);
        expect(await list()).toEqual([
          {
            id,
            gateway: "SSLCOMMERZ",
            reference: ref,
            amount: total,
            paid_at: expect.any(String),
            customer: "Test Shopper",
            phone: "01700000000",
            order: null,
            // Same phone and email: a hint for staff, nothing is done with it.
            newer_order: { id: expect.any(String), display_id: expect.any(Number) },
          },
        ]);

        const asked = ssl.requests.length;
        expect((await count(id)).data.code).toBe("no_order");
        expect((await sent(id, total + 1)).data.code).toBe("too_much");
        expect((await sent(id, 100)).status).toBe(200);
        expect(await list()).toMatchObject([{ amount: total - 100 }]);
        // The same panel reference is the same refund, whatever its amount.
        expect((await sent(id, 100, owner, "rf-123")).data.code).toBe("repeated");
        expect((await sent(id, total - 100, owner, "RF-124")).status).toBe(200);
        expect(await list()).toEqual([]);
        expect((await sent(id, 1, owner, "RF-125")).data.code).toBe("gone");
        expect(await refunds(id)).toMatchObject([
          { amount: "100.00", status: "succeeded", note: "RF-123" },
          { amount: (total - 100).toFixed(2), status: "succeeded", note: "RF-124" },
        ]);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("a late notification places the order: the payment leaves the list", async () => {
        const { cart, ref, id, total } = await taken();
        expect(await list()).toHaveLength(1);
        expect((await notify(ref)).status).toBe(200);
        for (let i = 0; i < 60 && (await list()).length; i++) await sleep(500);
        expect(await list()).toEqual([]);
        expect(await orderOf(cart.cartId)).toBeTruthy();
        expect((await sent(id, total)).data.code).toBe("gone");
        expect(await refunds(id)).toEqual([]);
      });

      it("once refunded, neither a notification nor the shopper's return places an order", async () => {
        const { cart, ref, id, total } = await taken();
        // A part of it does not free the cart.
        expect((await sent(id, 100, owner, "RF-1")).status).toBe(200);
        expect((await cart.startPayment(COD_PROVIDER)).data.code).toBe("cart_payment_open");
        expect((await sent(id, total - 100, owner, "RF-2")).status).toBe(200);
        expect((await notify(ref)).status).toBe(200);
        expect((await cart.complete()).type).toBe("refused");
        await sleep(8_000);
        expect(await orderOf(cart.cartId)).toBeUndefined();
        expect(await refunds(id)).toHaveLength(2);
        // The shopper can still order the cart in another way.
        expect((await cart.startPayment(COD_PROVIDER)).status).toBe(200);
        expect((await cart.complete()).type).toBe("order");
        expect(await list()).toEqual([]);
      });

      /** A payment that is recorded as refunded, and one the shop never saved, settled by staff. */
      const dealtWith = [
        {
          how: "recorded as refunded",
          open: async () => {
            const { cart, ref, id, total } = await taken();
            return { cart, ref, act: () => sent(id, total) };
          },
        },
        {
          how: "settled with a note",
          open: async () => {
            const cart = await gatewayCart(api, container);
            await cart.startPayment(PROVIDER);
            const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
            ssl.attempt(ref, { status: "VALID", amount });
            await tellRefundNeeded({ gateway: "sslcommerz", ref, reference: ref, amount });
            const { notes } = (await api.get("/admin/unsettled-payments", { headers: owner })).data;
            const act = () =>
              post(`/admin/unsettled-payments/notes/${notes[0].id}/settle`, { note: "Sent back" });
            return { cart, ref, act };
          },
        },
      ];

      it.each(dealtWith)(
        "$how: the cart is free in the same hold of its lock, so nothing comes in between",
        async ({ open }) => {
          const { cart, act } = await open();
          const locking = container.resolve(Modules.LOCKING);
          const execute = locking.execute.bind(locking);
          let holds = 0;
          let late: ReturnType<typeof cart.complete> | undefined;
          const spy = jest.spyOn(locking, "execute").mockImplementation((keys, job, args) => {
            if (keys !== cart.cartId || holds++) return execute(keys, job, args);
            return execute(
              keys,
              async (signal?: AbortSignal) => {
                // The gateway's answer arrives now, and waits for the lock.
                late = cart.complete();
                await sleep(500);
                const result = await job(signal);
                expect(await cart.session()).toBeUndefined();
                return result;
              },
              args,
            );
          });
          try {
            expect((await act()).status).toBe(200);
            expect(late).toBeDefined();
            expect((await late!).type).toBe("refused");
          } finally {
            spy.mockRestore();
          }
          expect(await orderOf(cart.cartId)).toBeUndefined();
        },
      );

      it.each(dealtWith)(
        "$how: a late notification makes no order and no refund, and the staff entry stays as it is",
        async ({ open }) => {
          const { cart, ref, act } = await open();
          expect((await act()).status).toBe(200);
          const books = () =>
            Promise.all([
              sql(`select id, canceled_at from payment where payment_session_id = ?`, [
                `payses_${ref}`,
              ]),
              sql(`select id, amount from refund where deleted_at is null`),
              sql(`select id, action from audit_entry where entity_type = 'payment' order by id`),
            ]);
          const before = await books();
          const asked = ssl.requests.length;
          expect((await notify(ref)).status).toBe(200);
          await sleep(8_000);
          expect(await sql(`select outcome from webhook_event where reference = ?`, [ref])).toEqual(
            [{ outcome: "unmatched" }],
          );
          expect(await books()).toEqual(before);
          expect(ssl.requests).toHaveLength(asked);
          expect(await orderOf(cart.cartId)).toBeUndefined();
          const { notes, payments } = (
            await api.get("/admin/unsettled-payments", { headers: owner })
          ).data;
          expect([notes, payments]).toEqual([[], []]);
        },
      );

      it("staff were told to refund a payment that was never confirmed: no order from it any more", async () => {
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
        ssl.attempt(ref, { status: "VALID", amount });
        const needed = { gateway: "sslcommerz" as const, ref, reference: ref, amount };
        expect(await tellRefundNeeded(needed)).toBe(true);

        const noOrder = async () => {
          expect((await cart.complete()).type).toBe("refused");
          expect((await notify(ref)).status).toBe(200);
          await sleep(8_000);
          expect(await orderOf(cart.cartId)).toBeUndefined();
        };
        await noOrder();
        expect(await tellRefundNeeded(needed)).toBe(true);
        expect(await audits("payment.refund_needed")).toHaveLength(1);
        const notes = async () =>
          (await api.get("/admin/unsettled-payments", { headers: owner })).data.notes;
        const open = await notes();
        expect(open).toMatchObject([{ kind: "payment_not_saved", reference: ref, order: null }]);

        // Settled by staff: off the list, and the payment is still theirs.
        const settle = (headers: object) =>
          post(
            `/admin/unsettled-payments/notes/${open[0].id}/settle`,
            { note: "Sent back from the panel" },
            headers,
          );
        // A customer's money: "mark as paid" alone is not enough, nor is the refund right alone.
        const accounts = (await staffUser(container, "accounts")).headers;
        for (const headers of [accounts, (await refunder()).headers]) {
          expect((await settle(headers)).status).toBe(403);
        }
        expect(await notes()).toHaveLength(1);
        expect((await settle(owner)).status).toBe(200);
        expect(await notes()).toEqual([]);
        await noOrder();
      });

      it("a note whose payment was saved after the list was loaded: closing it answers 409", async () => {
        const cart = await gatewayCart(api, container);
        await cart.startPayment(PROVIDER);
        const { ref, amount } = (await cart.session()).data as { ref: string; amount: string };
        ssl.attempt(ref, { status: "VALID", amount });
        await tellRefundNeeded({ gateway: "sslcommerz", ref, reference: ref, amount });
        const { data } = await api.get("/admin/unsettled-payments", { headers: owner });
        await container.resolve(Modules.PAYMENT).authorizePaymentSession(`payses_${ref}`, {});
        const res = await post(`/admin/unsettled-payments/notes/${data.notes[0].id}/settle`, {
          note: "Sent back from the panel",
        });
        expect([res.status, res.data.type]).toEqual([409, "not_allowed"]);
        expect(await audits("payment.refund_needed_settled")).toEqual([]);
        // The money is still to be refunded: listed from the payment itself.
        await age(
          (await sql(`select id from payment where payment_session_id = ?`, [`payses_${ref}`]))[0]!
            .id,
          20,
        );
        expect(await list()).toMatchObject([{ reference: ref, order: null }]);
      });

      it("a refund row that Medusa deleted again does not count as a refund", async () => {
        const { cart, id, total } = await taken();
        const payments = container.resolve(Modules.PAYMENT) as unknown as {
          createRefunds: (data: object) => Promise<{ id: string }>;
        };
        const { id: refundId } = await payments.createRefunds({ payment: id, amount: total });
        await sql(`update refund set deleted_at = now() where id = ?`, [refundId]);
        expect((await cart.complete()).type).toBe("order");
      });

      it("the refund is recorded while the shopper comes back: an order or a refund, never both", async () => {
        const { cart, id, total } = await taken();
        const [recorded, completed] = await Promise.all([sent(id, total), cart.complete()]);
        expect(recorded.status === 200).toBe(completed.type === "refused");
        expect(await refunds(id)).toHaveLength(recorded.status === 200 ? 1 : 0);
        expect(await list()).toEqual([]);
      });

      it("who may do what: seeing needs orders.view; settling needs its right and a person", async () => {
        const { id, total, orderId } = await paidTwice();
        const manager = (await staffUser(container, "order_manager")).headers;
        const nobody = (await staffUser(container)).headers;
        const { result: keys } = await createApiKeysWorkflow(container).run({
          input: { api_keys: [{ title: "Test", type: "secret", created_by: "test" }] },
        });
        const key = {
          authorization: "Basic " + Buffer.from(`${keys[0]!.token}:`).toString("base64"),
        };
        expect(await list(manager)).toHaveLength(1);
        const refused = await api.get("/admin/unsettled-payments", {
          headers: nobody,
          validateStatus: () => true,
        });
        expect(refused.status).toBe(403);
        for (const headers of [manager, nobody, key]) {
          expect((await sent(id, total, headers)).status).toBe(403);
        }
        for (const headers of [nobody, key]) expect((await count(id, headers)).status).toBe(403);
        expect((await sent(id, total, owner, " ")).status).toBe(400);
        expect((await sent(id, 0)).status).toBe(400);
        expect(await refunds(id)).toEqual([]);
        expect(await due(orderId)).toBe(total);
      });

      it("ordered with cash on delivery: a warning everywhere until it is counted for the order", async () => {
        await api.post(
          "/admin/integrations/steadfast",
          { values: { ...STEADFAST_VALUES } },
          { headers: owner },
        );
        const { id, ref, total, orderId } = await paidTwice();
        fakeCouriers(realFetch);
        const parcel = await pack(orderId);
        const book = () =>
          post(`/admin/orders/${orderId}/fulfillments/${parcel}/courier-booking`, {
            courier: "steadfast",
          });
        const page = async () =>
          (await api.get(`/admin/orders/${orderId}/refunds-by-hand`, { headers: owner })).data
            .unsettled;

        expect(await list()).toMatchObject([
          { id, amount: total, order: { id: orderId, display_id: expect.any(Number) } },
        ]);
        expect(await page()).toBe(total);
        expect(await label(orderId)).toContain("before you send the parcel.");
        const refused = await book();
        expect(refused.status).toBe(400);
        expect(refused.data.message).toContain("is not counted for this order");
        // Medusa's own refund would take money off an order that never had it.
        const onOrder = await post(`/admin/payments/${id}/refund`, { amount: total });
        expect(onOrder.data.code).toBe("payment_unsettled");
        expect((await post(`/admin/orders/${orderId}/cancel`)).status).toBe(409);

        const asked = ssl.requests.length;
        const both = await Promise.all([count(id), count(id)]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await list()).toEqual([]);
        expect(await page()).toBe(0);
        expect(await due(orderId)).toBe(0);
        expect(await audits("payment.counted_for_order")).toEqual([
          {
            entity_id: `payses_${ref}`,
            actor_user_id: expect.any(String),
            after: {
              gateway: "sslcommerz",
              reference: ref,
              amount: total.toFixed(2),
              order_id: orderId,
            },
          },
        ]);
        const payments = await orderPayments(container, orderId);
        expect(payments.find((p) => p.provider_id === COD_PROVIDER).canceled_at).toBeTruthy();
        const printed = await label(orderId);
        expect(printed).not.toContain("Settle it");
        expect(printed).toContain("Collect no cash");
        expect((await book()).status).toBe(200);
        const [{ body }] = (global.fetch as jest.Mock).mock.calls
          .filter(([url]) => String(url).includes("create_order"))
          .map(([, init]) => ({ body: String(init.body) }));
        expect(JSON.parse(body).cod_amount).toBe(0);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("a write fails halfway: the payment stays in the list, and the same click again settles it once", async () => {
        const { id, total, orderId } = await paidTwice();
        for (const table of ["order_transaction", "audit_entry"]) {
          for (const settle of [() => count(id), () => sent(id, total)]) {
            expect((await whileBroken(table, "insert", settle)).status).toBe(500);
            expect(await list()).toMatchObject([{ id, amount: total }]);
            expect(await refunds(id)).toEqual([]);
            expect(await due(orderId)).toBe(total);
          }
        }
        expect((await count(id)).status).toBe(200);
        expect(await list()).toEqual([]);
        expect(await due(orderId)).toBe(0);
        expect(await audits("payment.counted_for_order")).toHaveLength(1);
        expect(await audits("payment.refund_sent_by_hand")).toEqual([]);
      });

      /** The cash payments of the order that are still to be collected, in taka. */
      const openCash = async (orderId: string) =>
        (await orderPayments(container, orderId))
          .filter((p) => p.provider_id === COD_PROVIDER && !p.canceled_at && !p.captured_at)
          .map((p) => Number(p.amount));

      it("counting could not be saved, then refunded instead: exactly one open cash payment, for what the order owes", async () => {
        const { id, total, orderId } = await paidTwice();
        for (const table of ["order_transaction", "audit_entry"]) {
          expect((await whileBroken(table, "insert", () => count(id))).status).toBe(500);
          expect(await openCash(orderId)).toEqual([total]);
          expect(await waiting(orderId)).toHaveLength(1);
        }
        expect((await sent(id, total)).status).toBe(200);
        expect(await due(orderId)).toBe(total);
        expect(await openCash(orderId)).toEqual([total]);
      });

      /** The order's sessions and collections that still wait for cash. */
      const waiting = async (orderId: string) =>
        sql(
          `select ps.status::text as status from order_payment_collection opc
             join payment_session ps on ps.payment_collection_id = opc.payment_collection_id
            where opc.order_id = ? and ps.provider_id = ? and ps.deleted_at is null
              and ps.status <> 'canceled'
           union all
           select pc.status::text from order_payment_collection opc
             join payment_collection pc on pc.id = opc.payment_collection_id
            where opc.order_id = ? and pc.status in ('not_paid', 'awaiting')`,
          [orderId, COD_PROVIDER, orderId],
        );

      it("an advance in cash was recorded: the online payment covers the rest, and no cash stays open", async () => {
        const { id, total, orderId } = await paidTwice();
        const advance = await recordAdvance(api, orderId, { headers: owner }, 1000);
        expect([advance.status, advance.data.message]).toEqual([200, undefined]);
        // Left to be paid by an order change: "Mark as paid" would offer it.
        await sql(
          `insert into payment_collection (id, currency_code, amount, raw_amount, status)
           values ('paycol_left', 'bdt', 500, '{"value":"500","precision":20}', 'not_paid')`,
        );
        await sql(
          `insert into order_payment_collection (id, order_id, payment_collection_id)
           values ('ordpay_left', ?, 'paycol_left')`,
          [orderId],
        );
        expect(await due(orderId)).toBe(total - 1000);
        expect(await waiting(orderId)).toHaveLength(2);
        expect((await count(id)).status).toBe(200);
        expect(await due(orderId)).toBe(0);
        expect(await openCash(orderId)).toEqual([]);
        expect(await waiting(orderId)).toEqual([]);
        // The advance stays recorded, and what is left of the online payment is to be refunded.
        const cod = (await orderPayments(container, orderId)).find(
          (p) => p.provider_id === COD_PROVIDER,
        );
        expect(
          await sql(`select amount::float as amount from capture where payment_id = ?`, [cod.id]),
        ).toEqual([{ amount: 1000 }]);
        expect(await refunds(cod.id)).toEqual([]);
        expect(await list()).toMatchObject([{ id, amount: 1000 }]);
      });

      it("another online payment that is not captured is left alone, and no gateway is asked", async () => {
        const { id, total, orderId } = await paidTwice();
        await sql(
          `insert into payment_session (id, currency_code, amount, raw_amount, provider_id, data, status, payment_collection_id)
           select 'payses_open', currency_code, amount, raw_amount, provider_id, '{"ref":"open"}', 'authorized', payment_collection_id
             from payment where id = ?`,
          [id],
        );
        await sql(
          `insert into payment (id, currency_code, amount, raw_amount, provider_id, data, payment_collection_id, payment_session_id)
           select 'pay_open', currency_code, amount, raw_amount, provider_id, '{"ref":"open"}', payment_collection_id, 'payses_open'
             from payment where id = ?`,
          [id],
        );
        const asked = ssl.requests.length;
        expect((await count(id)).status).toBe(200);
        expect(await due(orderId)).toBe(0);
        expect(await openCash(orderId)).toEqual([]);
        expect(
          await sql(
            `select p.amount::float as amount, p.canceled_at, p.captured_at, ps.status::text as status
               from payment p join payment_session ps on ps.id = p.payment_session_id
              where p.id = 'pay_open'`,
          ),
        ).toEqual([{ amount: total, canceled_at: null, captured_at: null, status: "authorized" }]);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("recorded cash that the order's balance does not show: people look first", async () => {
        const { id, total, orderId } = await paidTwice();
        const cod = (await orderPayments(container, orderId)).find(
          (p) => p.provider_id === COD_PROVIDER,
        );
        // Twice, and neither on the order's books: perhaps the same money.
        for (let i = 0; i < 2; i++) {
          await container
            .resolve(Modules.PAYMENT)
            .capturePayment({ payment_id: cod.id, amount: 1000 });
        }
        expect((await count(id)).data.code).toBe("look_first");
        expect(await openCash(orderId)).toEqual([total]);
        expect(await audits("payment.counted_for_order")).toEqual([]);
      });

      describe("delivered without cash (issue 1978)", () => {
        const byOwner = (id: string, says: object, headers: object = owner) =>
          post(`/admin/unsettled-payments/${id}/count-by-owner`, says, headers);
        const countDelivered = (id: string, headers: object = owner) =>
          byOwner(id, { no_cash_collected: true }, headers);
        const ship = async (orderId: string, parcel: string) => {
          const { data } = await api.get(`/admin/orders/${orderId}?fields=*items`, {
            headers: owner,
          });
          const items = data.order.items.map((i: any) => ({ id: i.id, quantity: i.quantity }));
          const path = `/admin/orders/${orderId}/fulfillments/${parcel}`;
          const res = await post(`${path}/shipments`, {
            items,
            labels: [{ tracking_number: "TEST-10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          });
          expect([res.status, res.data.message]).toEqual([200, undefined]);
        };
        const deliver = async (orderId: string, parcel: string) =>
          expect(
            (await post(`/admin/orders/${orderId}/fulfillments/${parcel}/mark-as-delivered`))
              .status,
          ).toBe(200);
        const cashList = async () =>
          (await api.get("/admin/cod-cash", { headers: owner })).data.orders.map(
            (o: any) => o.order_id,
          );

        it("the Owner counts it once; not before the delivery, and no other role", async () => {
          const { id, ref, total, orderId } = await paidTwice();
          const parcel = await pack(orderId);
          expect(await list()).toMatchObject([{ order: { delivered: false } }]);
          expect((await countDelivered(id)).data.code).toBe("parcel_out");
          await ship(orderId, parcel);
          expect((await countDelivered(id)).data.code).toBe("parcel_out");
          await deliver(orderId, parcel);
          expect(await list()).toMatchObject([{ order: { delivered: true } }]);
          expect(await cashList()).toEqual([orderId]);

          expect((await count(id)).data.code).toBe("sent_out");
          for (const role of ["accounts", "order_manager", "developer"]) {
            const { headers } = await staffUser(container, role);
            expect([role, (await countDelivered(id, headers)).status]).toEqual([role, 403]);
          }
          expect(await due(orderId)).toBe(total);
          expect(await openCash(orderId)).toEqual([total]);

          // Saved together with its log entry, or not at all.
          for (const table of ["order_transaction", "audit_entry"]) {
            const res = await whileBroken(table, "insert", () => countDelivered(id));
            expect(res.status).toBe(500);
            expect(await due(orderId)).toBe(total);
            expect(await openCash(orderId)).toEqual([total]);
          }
          const asked = ssl.requests.length;
          const both = await Promise.all([countDelivered(id), countDelivered(id)]);
          expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(await list()).toEqual([]);
          expect(await due(orderId)).toBe(0);
          expect(await openCash(orderId)).toEqual([]);
          expect(await cashList()).toEqual([]);
          expect(await refunds(id)).toEqual([]);
          expect(await audits("payment.counted_for_order")).toEqual([
            {
              entity_id: `payses_${ref}`,
              actor_user_id: expect.any(String),
              after: {
                gateway: "sslcommerz",
                reference: ref,
                amount: total.toFixed(2),
                order_id: orderId,
                delivered_without_cash: true,
              },
            },
          ]);
          expect(ssl.requests).toHaveLength(asked);
        });

        it("counted, then exchanged for a dearer product: the replacement collects its own amount", async () => {
          const { id, total, orderId } = await paidTwice();
          const first = await pack(orderId);
          await ship(orderId, first);
          await deliver(orderId, first);
          expect((await countDelivered(id)).data).toEqual({ ok: true });

          const ok = async (path: string, body: object = {}) => {
            const res = await post(path, body);
            expect([path, res.status, res.data.message]).toEqual([path, 200, undefined]);
            return res.data;
          };
          const items = async () =>
            (await api.get(`/admin/orders/${orderId}?fields=*items`, { headers: owner })).data.order
              .items as { id: string; variant_id: string; unit_price: number }[];
          const [old] = await items();
          const { exchange } = await ok("/admin/exchanges", { order_id: orderId });
          const path = `/admin/exchanges/${exchange.id}`;
          await ok(`${path}/inbound/items`, { items: [{ id: old!.id, quantity: 1 }] });
          // So much dearer that the same amount is due again.
          const unit_price = old!.unit_price + total;
          await ok(`${path}/outbound/items`, {
            items: [{ variant_id: old!.variant_id, quantity: 1, unit_price }],
          });
          await ok(`${path}/request`);
          expect(await allOpenCash(orderId)).toEqual([total]);

          const added = (await items()).find((i) => i.id !== old!.id)!;
          await ok(`/admin/orders/${orderId}/fulfillments`, {
            items: [{ id: added.id, quantity: 1 }],
          });
          const { parcels } = (
            await api.get(`/admin/orders/${orderId}/parcel-cash`, { headers: owner })
          ).data;
          expect(parcels.find((p: any) => p.id !== first).cod_amount).toBe(total);
          expect(await label(orderId)).toContain(total.toLocaleString("en-IN"));
        });

        /** In every collection of the order: `openCash` reads only the first. */
        const allOpenCash = async (orderId: string) =>
          (
            await sql(
              `select p.amount::float as amount from payment p
                 join order_payment_collection opc on opc.payment_collection_id = p.payment_collection_id
                where opc.order_id = ? and p.provider_id = ? and p.canceled_at is null
                  and p.captured_at is null and p.deleted_at is null`,
              [orderId, COD_PROVIDER],
            )
          ).map((p) => p.amount);
        /** Another piece on the order; the answer is its price. */
        const oneMore = async (orderId: string) => {
          const before = await due(orderId);
          const { data } = await api.get(`/admin/orders/${orderId}?fields=*items`, {
            headers: owner,
          });
          const [item] = data.order.items;
          const edit = `/admin/order-edits`;
          expect((await post(edit, { order_id: orderId })).status).toBe(200);
          const quantity = item.quantity + 1;
          expect(
            (await post(`${edit}/${orderId}/items/item/${item.id}`, { quantity })).status,
          ).toBe(200);
          expect((await post(`${edit}/${orderId}/confirm`)).status).toBe(200);
          return (await due(orderId)) - before;
        };

        it("counted, then an edit beside new online money: only what is owed opens, not the old cash", async () => {
          const { id, orderId } = await paidTwice();
          const parcel = await pack(orderId);
          await ship(orderId, parcel);
          await deliver(orderId, parcel);
          expect((await countDelivered(id)).data).toEqual({ ok: true });

          const module = container.resolve(Modules.PAYMENT);
          const { result } = await createOrderPaymentCollectionWorkflow(container).run({
            input: { order_id: orderId, amount: 100 },
          });
          const session = await module.createPaymentSession(result[0]!.id, {
            provider_id: PROVIDER,
            amount: 100,
            currency_code: "bdt",
            data: {},
          });
          const price = await oneMore(orderId);
          expect(await allOpenCash(orderId)).toEqual([]);
          ssl.attempt(session.data!.ref as string, { status: "VALID", amount: "100.00" });
          const bus = container.resolve(Modules.EVENT_BUS);
          const opened = TestEventUtils.waitSubscribersExecution("payment.captured", bus as never);
          await processPaymentWorkflow(container).run({
            input: { action: "captured", data: { session_id: session.id, amount: 100 } },
          });
          await opened;
          expect(await due(orderId)).toBe(price - 100);
          expect(await allOpenCash(orderId)).toEqual([price - 100]);
        });

        it("an edit leaves the collection of an online payment with money as it is", async () => {
          const { id, orderId } = await paidTwice({ paid: 3, ordered: 1 });
          const collection = async () =>
            (
              await sql(
                `select pc.status::text as status from payment_collection pc
                   join payment p on p.payment_collection_id = pc.id where p.id = ?`,
                [id],
              )
            )[0]!.status;
          const before = await collection();
          expect(before).toBe("completed");
          await oneMore(orderId);
          expect(await allOpenCash(orderId)).toEqual([await due(orderId)]);
          expect(await collection()).toBe(before);
          expect((await count(id)).data).toEqual({ ok: true });
          expect(await collection()).toBe(before);
          expect(await allOpenCash(orderId)).toEqual([]);
        });

        it("refused when cash was recorded after the delivery: only a refund is left", async () => {
          const { id, total, orderId } = await paidTwice();
          const parcel = await pack(orderId);
          await ship(orderId, parcel);
          await deliver(orderId, parcel);
          const cod = (await orderPayments(container, orderId)).find(
            (p) => p.provider_id === COD_PROVIDER,
          );
          expect((await post(`/admin/payments/${cod.id}/capture`)).status).toBe(200);
          expect((await countDelivered(id)).data.code).toBe("cash_recorded");
          expect(await audits("payment.counted_for_order")).toEqual([]);
          expect((await sent(id, total)).status).toBe(200);
          expect(await list()).toEqual([]);
        });

        it("an advance from before the delivery stays: the online payment covers the rest", async () => {
          const { id, total, orderId } = await paidTwice();
          const advance = await recordAdvance(api, orderId, { headers: owner }, 1000);
          expect([advance.status, advance.data.message]).toEqual([200, undefined]);
          const parcel = await pack(orderId);
          await ship(orderId, parcel);
          await deliver(orderId, parcel);
          expect(await due(orderId)).toBe(total - 1000);
          expect((await countDelivered(id)).data).toEqual({ ok: true });
          expect(await due(orderId)).toBe(0);
          expect(await openCash(orderId)).toEqual([]);
          expect(await cashList()).toEqual([]);
          expect(await list()).toMatchObject([{ id, amount: 1000 }]);
        });

        it("an advance that was given back in cash: people look first, before and after the delivery", async () => {
          const { id, total, orderId } = await paidTwice();
          const advance = await recordAdvance(api, orderId, { headers: owner }, 1000);
          expect([advance.status, advance.data.message]).toEqual([200, undefined]);
          const cod = (await orderPayments(container, orderId)).find(
            (p) => p.provider_id === COD_PROVIDER,
          );
          const back = await post(`/admin/payments/${cod.id}/refund`, { amount: 1000 });
          expect([back.status, back.data.message]).toEqual([200, undefined]);
          expect((await count(id)).data.code).toBe("cash_returned");
          const parcel = await pack(orderId);
          await ship(orderId, parcel);
          await deliver(orderId, parcel);
          expect((await countDelivered(id)).data.code).toBe("cash_returned");
          expect(await openCash(orderId)).toEqual([total]);
          expect(await audits("payment.counted_for_order")).toEqual([]);
          expect(await list()).toMatchObject([{ id, amount: total }]);
        });

        it("a cancelled parcel that may still be at the courier: only the Owner, who checked there", async () => {
          const { id, total, orderId } = await paidTwice();
          const parcel = await pack(orderId);
          // Booked without an answer from the courier, then cancelled in the admin.
          await sql(
            `update fulfillment set canceled_at = now(), metadata = coalesce(metadata, '{}'::jsonb) ||
                 '{"courier_booking_pending":{"courier":"pathao","reference":"T-1","at":"2026-12-01T00:00:00Z"}}'::jsonb
              where id = ?`,
            [parcel],
          );
          const { headers } = await staffUser(container, "accounts");
          expect((await count(id, headers)).data.code).toBe("parcel_unclear");
          expect((await byOwner(id, { parcel_cancelled: true }, headers)).status).toBe(403);
          expect((await byOwner(id, {})).data).toEqual({ ok: false, warning: "parcel_unclear" });
          expect((await byOwner(id, { parcel_cancelled: false })).status).toBe(400);
          expect(await due(orderId)).toBe(total);
          expect(await openCash(orderId)).toEqual([total]);
          expect(await audits("payment.counted_for_order")).toEqual([]);

          expect((await byOwner(id, { parcel_cancelled: true })).data).toEqual({ ok: true });
          expect(await due(orderId)).toBe(0);
          expect(await openCash(orderId)).toEqual([]);
          expect(await audits("payment.counted_for_order")).toMatchObject([
            { after: { order_id: orderId, parcel_cancelled_at_courier: true } },
          ]);
        });
      });

      it("counted for the order, more than what is due: the rest stays as a refund to send", async () => {
        const { id, total, orderId } = await paidTwice({ paid: 2, ordered: 1 });
        const left = total - (await due(orderId));
        expect(left).toBeGreaterThan(0);
        expect((await count(id)).status).toBe(200);
        expect(await due(orderId)).toBe(0);
        expect(await list()).toMatchObject([{ id, amount: left, order: { id: orderId } }]);
        expect((await count(id)).data.code).toBe("does_not_fit");
        expect((await sent(id, left + 1)).data.code).toBe("too_much");
        expect((await sent(id, left)).status).toBe(200);
        expect(await list()).toEqual([]);
        expect(await due(orderId)).toBe(0);
        // What the order counts is refunded on the order page as usual, and no more than that.
        expect(
          (await post(`/admin/payments/${id}/refund`, { amount: total - left + 1 })).status,
        ).toBe(400);
        // The order's books: 0 for the money it never counted, then only what was refunded now.
        expect((await post(`/admin/payments/${id}/refund`, { amount: 100 })).status).toBe(200);
        expect(await booked(orderId)).toEqual([0, -100]);
        expect(await due(orderId)).toBe(0);
      });

      it("sent back instead: two clicks record it once, the cash stays due, and the order can be cancelled", async () => {
        const { id, ref, total, orderId } = await paidTwice();
        const second = (await staffUser(container, "owner")).headers;
        const asked = ssl.requests.length;
        const both = await Promise.all([sent(id, total), sent(id, total, second, "RF-124")]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await refunds(id)).toHaveLength(1);
        expect(await audits("payment.refund_sent_by_hand")).toEqual([
          {
            entity_id: `payses_${ref}`,
            actor_user_id: expect.any(String),
            after: {
              gateway: "sslcommerz",
              reference: ref,
              amount: total.toFixed(2),
              refund_reference: expect.stringMatching(/^RF-12[34]$/),
            },
          },
        ]);
        expect(await list()).toEqual([]);
        expect(await due(orderId)).toBe(total);
        await pack(orderId);
        expect(await label(orderId)).toContain("Cash to collect");
        const [f] = await sql(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [orderId],
        );
        await post(`/admin/orders/${orderId}/fulfillments/${f!.id}/cancel`);
        expect((await post(`/admin/orders/${orderId}/cancel`)).status).toBe(200);
        expect(ssl.requests).toHaveLength(asked);
      });

      it("a cancelled order that holds money, however it got there: listed until it is refunded", async () => {
        const { id, total, orderId } = await paidOrder();
        expect(await list()).toEqual([]);
        // Money that was captured after the cancel: read from the data, no event is needed.
        await sql(`update "order" set status = 'canceled', canceled_at = now() where id = ?`, [
          orderId,
        ]);
        expect(await list()).toMatchObject([
          { id, amount: total, order: { id: orderId, cancelled: true }, newer_order: null },
        ]);
        expect((await count(id)).data.code).toBe("no_order");
        expect((await post(`/admin/payments/${id}/refund`, { amount: total })).data.code).toBe(
          "order_canceled",
        );
        const asked = ssl.requests.length;
        expect((await sent(id, 100)).status).toBe(200);
        expect(await list()).toMatchObject([{ amount: total - 100 }]);
        expect((await sent(id, total - 100, owner, "RF-124")).status).toBe(200);
        expect(await list()).toEqual([]);
        expect(await booked(orderId)).toEqual([-100, -(total - 100)]);
        expect(ssl.requests).toHaveLength(asked);
      });

      describe("erasing the customer: online money comes first (issue 2203)", () => {
        const customerOf = async (cartId: string) =>
          (await sql(`select customer_id from cart where id = ?`, [cartId]))[0]!
            .customer_id as string;
        const numberOf = async (orderId: string) =>
          Number(
            (await sql(`select display_id from "order" where id = ?`, [orderId]))[0]!.display_id,
          );
        /** As an order that was cancelled before the payment came in. */
        const cancelled = (orderId: string) =>
          sql(`update "order" set status = 'canceled', canceled_at = now() where id = ?`, [
            orderId,
          ]);
        /** The points name the money, and with the right tick the erase is refused all the same. */
        const refusedWith = async (customer: string, why: string, owed?: object[]) => {
          const { points, tick } = await readOpenPoints(api, customer, owner);
          if (owed) expect(points.owed).toEqual(owed);
          const res = await eraseCustomer(api, customer, owner, points.fingerprint ? tick : {});
          expect([res.status, res.data.message]).toEqual([400, why]);
          expect(await audits("customer.erase")).toEqual([]);
        };
        const erased = async (customer: string) => {
          const { points, tick } = await readOpenPoints(api, customer, owner);
          const res = await eraseCustomer(api, customer, owner, points.fingerprint ? tick : {});
          expect([res.status, res.data.message]).toEqual([200, undefined]);
        };

        it("a cancelled order that did not count it: refused until all of it is recorded as sent back", async () => {
          const { cart, id, total, orderId } = await paidTwice();
          await cancelled(orderId);
          const customer = await customerOf(cart.cartId);
          const order = await numberOf(orderId);
          await refusedWith(customer, moneyOfOrder(order), [{ order, amount: total }]);
          expect((await sent(id, 100)).status).toBe(200);
          await refusedWith(customer, moneyOfOrder(order), [{ order, amount: total - 100 }]);
          expect((await sent(id, total - 100, owner, "RF-124")).status).toBe(200);
          expect((await readOpenPoints(api, customer, owner)).points.owed).toEqual([]);
          await erased(customer);
        });

        it("a cancelled order that did count it, named once; a new payment may not be listed yet", async () => {
          const { id, orderId, total } = await paidOrder();
          await cancelled(orderId);
          const order = await numberOf(orderId);
          const [row] = await sql(`select customer_id from "order" where id = ?`, [orderId]);
          await refusedWith(row!.customer_id, moneyOfOrder(order), [{ order, amount: total }]);
          await age(id, 1);
          await refusedWith(row!.customer_id, moneyOfOrder(order, false));
        });

        it("paid twice, and the order is delivered", async () => {
          const { cart, orderId } = await paidTwice();
          const parcel = await pack(orderId);
          const path = `/admin/orders/${orderId}/fulfillments/${parcel}`;
          await sql(`update fulfillment set shipped_at = now() where id = ?`, [parcel]);
          expect((await post(`${path}/mark-as-delivered`)).status).toBe(200);
          await refusedWith(await customerOf(cart.cartId), moneyOfOrder(await numberOf(orderId)));
        });

        it("paid, no order: also when the cart is marked as ordered", async () => {
          const { cart, id, total } = await taken();
          const customer = await customerOf(cart.cartId);
          await refusedWith(customer, PAID_WITHOUT_ORDER, [{ order: null, amount: total }]);
          await sql(`update cart set completed_at = now() where id = ?`, [cart.cartId]);
          await refusedWith(customer, PAID_WITHOUT_ORDER, [{ order: null, amount: total }]);
          await sql(`update cart set completed_at = null where id = ?`, [cart.cartId]);
          expect((await sent(id, total)).status).toBe(200);
          expect((await readOpenPoints(api, customer, owner)).points.owed).toEqual([]);
          await erased(customer);
        });

        it("a refund without a known outcome, or cut off while it was sent", async () => {
          const { cart, id, total, orderId } = await paidTwice();
          const customer = await customerOf(cart.cartId);
          const refund = (state: string, live: boolean) =>
            sql(
              `insert into refund (id, payment_id, amount, raw_amount, metadata, deleted_at)
               values ('ref_open', ?, ?::numeric, jsonb_build_object('value', ?::text, 'precision', 20),
                       jsonb_build_object('gateway', jsonb_build_object('state', ?::text)),
                       case when ?::boolean then null else now() end)
               on conflict (id) do update set metadata = excluded.metadata, deleted_at = excluded.deleted_at`,
              [id, total, String(total), state, live],
            );
          await cancelled(orderId);
          const why = refundOpen(await numberOf(orderId));
          await refund("unknown", false);
          await refusedWith(customer, why);
          // Still on the books as sent back: nothing else would show this money.
          await refund("sending", true);
          await refusedWith(customer, why, []);
          await sql(`delete from order_payment_collection where order_id = ?`, [orderId]);
          await refusedWith(customer, refundOpen(null));
        });

        it("the money of an order that has no customer is not shown as theirs", async () => {
          const { cart, orderId } = await paidTwice();
          await cancelled(orderId);
          const customer = await customerOf(cart.cartId);
          await sql(`update "order" set customer_id = null where id = ?`, [orderId]);
          expect((await readOpenPoints(api, customer, owner)).points.owed).toEqual([]);
        });

        it("an order without a customer record: the same check, on the money of this order (issue 2059)", async () => {
          const { cart, id, total, orderId } = await paidTwice();
          await cancelled(orderId);
          await sql(`update "order" set customer_id = null where id = ?`, [orderId]);
          await sql(`update cart set customer_id = null where id = ?`, [cart.cartId]);
          const path = `/admin/orders/${orderId}`;
          const order = await numberOf(orderId);
          const points = async () =>
            (await api.get(`${path}/open-points`, { headers: owner })).data.open_points;
          const erase = async (seen?: string) =>
            post(`${path}/erase`, { confirm: "ERASE", ...(seen && { open_points_seen: seen }) });
          const customers = async () => (await sql(`select count(*) from customer`))[0];
          const before = await customers();
          const refused = async (why: string) => {
            const res = await erase((await points()).fingerprint ?? undefined);
            expect([res.status, res.data.message]).toEqual([400, why]);
            expect(await customers()).toEqual(before);
            expect(await sql(`select customer_id from "order" where id = ?`, [orderId])).toEqual([
              { customer_id: null },
            ]);
            expect(await audits("customer.erase")).toEqual([]);
          };

          expect((await points()).owed).toEqual([{ order, amount: total }]);
          await refused(moneyOfOrder(order));
          // Staff work on its payment: they have the turn and the cart, and wait for the order. The
          // erase takes those first too, so neither waits for the other for ever.
          const locking = container.resolve(Modules.LOCKING);
          const key = orderMetadataLockKey(orderId);
          await locking.acquire(key, { ownerId: "a-colleague", expire: 60 });
          const working = sent(id, total);
          let free = true;
          for (let i = 0; free && i < 100; i++) {
            await new Promise((r) => setTimeout(r, 50));
            free = await locking.acquire(cart.cartId, { ownerId: "probe" }).then(
              () => locking.release(cart.cartId, { ownerId: "probe" }),
              () => false,
            );
          }
          expect(free).toBe(false);
          await refused(CHECKOUT_RUNNING);
          await locking.release(key, { ownerId: "a-colleague" });
          expect((await working).status).toBe(200);
          expect((await points()).owed).toEqual([]);

          // A payment started on its cart a few hours ago may still go through.
          await sql(
            `insert into payment_session (id, currency_code, amount, raw_amount, provider_id, data, status, payment_collection_id, created_at)
             select 'payses_started', 'bdt', 100, '{"value":"100"}', ?, '{}', 'pending', payment_collection_id, now() - interval '3 hours'
               from cart_payment_collection where cart_id = ? limit 1`,
            [PROVIDER, cart.cartId],
          );
          await refused(PAYMENT_IN_PROGRESS);
          await sql(`delete from payment_session where id = 'payses_started'`);

          const res = await erase();
          expect([res.status, res.data.message]).toEqual([200, undefined]);
        });
      });

      describe("a refund the gateway never confirmed", () => {
        /** Refund 500, or all of it, through the API; SSLCOMMERZ takes it and its answer is lost. */
        const unclear = async (all = false) => {
          const order = await paidOrder();
          const amount = all ? order.total : 500;
          ssl.state.failNext.set(REFUND_API, "lost");
          const res = await post(`/admin/payments/${order.id}/refund`, { amount });
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(res.data.message).toContain("answer on the order queue page");
          const [open] = await unclearList();
          expect(open).toMatchObject({
            payment_id: order.id,
            gateway: "SSLCOMMERZ",
            reference: order.ref,
            amount,
            order: { id: order.orderId },
          });
          return { ...order, refundId: open.id as string };
        };
        const answer = (p: { id: string; refundId: string }, body: object, headers = owner) =>
          post(`/admin/unsettled-payments/${p.id}/refunds/${p.refundId}/answer`, body, headers);
        const calls = () => ssl.requests.length;

        it("not sent: a role with only the refund right frees the payment; the next refund is a new one", async () => {
          const p = await unclear();
          const { user, headers } = await refunder();
          // The gateway's switch stays the owner's; this answer does not need it.
          const off = await post(
            "/admin/integrations/sslcommerz",
            { values: { refund_api: "off" } },
            headers,
          );
          expect(off.status).toBe(403);
          const manager = (await staffUser(container, "order_manager")).headers;
          expect((await answer(p, { sent: false, note: "Not there" }, manager)).status).toBe(403);
          expect((await answer(p, { sent: false })).status).toBe(400);
          expect((await answer(p, { sent: true, refund_reference: " " })).status).toBe(400);

          const asked = calls();
          expect((await post(`/admin/payments/${p.id}/refund`, { amount: 300 })).status).not.toBe(
            200,
          );
          const both = await Promise.all([
            answer(p, { sent: false, note: "Not in the panel" }, headers),
            answer(p, { sent: true, refund_reference: "RF-9" }),
          ]);
          expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
          expect(calls()).toBe(asked);
          expect(await unclearList()).toEqual([]);
          if (both[0]!.status !== 200) return; // the other answer won: tested below
          expect(await refunds(p.id)).toEqual([]);
          expect(await audits("payment.refund_not_sent")).toEqual([
            {
              entity_id: `payses_${p.ref}`,
              actor_user_id: user.id,
              after: {
                gateway: "sslcommerz",
                reference: p.ref,
                amount: "500.00",
                note: "Not in the panel",
              },
            },
          ]);
          const again = await post(`/admin/payments/${p.id}/refund`, { amount: 500 }, headers);
          expect(again.status).toBe(200);
          expect(calls()).toBeGreaterThan(asked);
          expect(await refunds(p.id)).toHaveLength(1);
          expect(await booked(p.orderId)).toEqual([-500]);
        });

        it("two staff members: a refund asked for before a colleague's answer never goes out after it", async () => {
          const p = await unclear();
          const { headers } = await refunder();
          const again = () => post(`/admin/payments/${p.id}/refund`, { amount: 500 });
          const asked = calls();
          // Nobody has answered: the same amount is refused, however often.
          for (let i = 0; i < 2; i++) {
            expect((await again()).data.message).toContain(
              "It is not known whether an earlier refund of 500.00 BDT",
            );
          }
          // One answers "not sent" while the other's refund already waits for the same payment.
          const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            transaction: <T>(
              fn: (trx: { raw: (q: string, b: unknown[]) => Promise<unknown> }) => Promise<T>,
            ) => Promise<T>;
          };
          // Each of the three keeps a connection, and one is free.
          const both = withConnectionsLeft(container, 4, async () => {
            const sent = await pg.transaction(async (trx) => {
              await trx.raw(
                `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
                [p.id],
              );
              const first = answer(p, { sent: false, note: "Not in the panel" }, headers);
              await new Promise((r) => setTimeout(r, 1000));
              const second = again();
              await new Promise((r) => setTimeout(r, 1000));
              return [first, second].map((request) => ({ request }));
            });
            return Promise.all(sent.map(({ request }) => request));
          });
          const [answered, refused] = await both;
          expect(answered.status).toBe(200);
          expect(refused.status).toBe(409);
          expect(refused.data.code).toBe("refund_answered");
          expect(refused.data.message).toContain("কিছু পাঠানো বা রেকর্ড করা হয়নি");
          expect(calls()).toBe(asked);
          expect(await refunds(p.id)).toEqual([]);
          // A new decision, made after the answer.
          expect((await again()).status).toBe(200);
          expect(await refunds(p.id)).toHaveLength(1);
        });

        it("sent: recorded with the panel's reference, on the order's books, and nothing is sent", async () => {
          const p = await unclear();
          const { headers } = await refunder();
          const asked = calls();
          const yes = { sent: true, refund_reference: "RF-500" };
          // A change is open: refused before anything is written, as a refund on the order is.
          const edit = await post("/admin/order-edits", { order_id: p.orderId });
          expect(edit.status).toBe(200);
          expect((await answer(p, yes, headers)).data.code).toBe("order_change_open");
          expect(await refunds(p.id)).toEqual([]);
          const undo = await api.delete(`/admin/order-edits/${p.orderId}`, { headers: owner });
          expect(undo.status).toBe(200);
          expect((await answer(p, yes, headers)).status).toBe(200);
          expect((await answer(p, yes, headers)).data.code).toBe("gone");
          expect(calls()).toBe(asked);
          expect(await unclearList()).toEqual([]);
          expect(await refunds(p.id)).toMatchObject([
            { amount: "500.00", status: "succeeded", note: "RF-500" },
          ]);
          expect(await booked(p.orderId)).toEqual([-500]);
          // The customer does not owe that money again: no courier asks for it.
          expect(await due(p.orderId)).toBe(0);
          // Free again: the rest is refunded as usual, and booked with its own amount.
          expect((await post(`/admin/payments/${p.id}/refund`, { amount: 300 })).status).toBe(200);
          expect(await booked(p.orderId)).toEqual([-500, -300]);
          expect(await due(p.orderId)).toBe(0);
        });

        it("sent, all of the payment: the order owes nothing, also after a second press", async () => {
          const p = await unclear(true);
          const yes = { sent: true, refund_reference: "RF-ALL" };
          expect((await answer(p, yes)).status).toBe(200);
          expect(await booked(p.orderId)).toEqual([-p.total]);
          expect(await due(p.orderId)).toBe(0);
          expect((await answer(p, yes)).data.code).toBe("gone");
          expect(await booked(p.orderId)).toEqual([-p.total]);
          expect(await due(p.orderId)).toBe(0);
        });

        it("sent, on an order with two payments: only the refunded one changes, and nothing is owed", async () => {
          const p = await unclear();
          // Two more are ordered and paid by hand.
          const [item] = await sql(`select item_id as id from order_item where order_id = ?`, [
            p.orderId,
          ]);
          for (const [path, body] of [
            ["", { order_id: p.orderId }],
            [`/${p.orderId}/items/item/${item!.id}`, { quantity: 3 }],
            [`/${p.orderId}/request`, {}],
            [`/${p.orderId}/confirm`, {}],
          ] as const) {
            expect([path, (await post(`/admin/order-edits${path}`, body)).status]).toEqual([
              path,
              200,
            ]);
          }
          const more = await due(p.orderId);
          expect(more).toBeGreaterThan(0);
          const [open] = await sql(
            `select pc.id from order_payment_collection opc
               join payment_collection pc on pc.id = opc.payment_collection_id
              where opc.order_id = ? and opc.deleted_at is null and pc.status = 'not_paid'`,
            [p.orderId],
          );
          const paid = await post(`/admin/payment-collections/${open!.id}/mark-as-paid`, {
            order_id: p.orderId,
          });
          expect(paid.status).toBe(200);
          expect(await due(p.orderId)).toBe(0);

          const yes = { sent: true, refund_reference: "RF-500" };
          for (const status of [200, 409]) {
            expect((await answer(p, yes)).status).toBe(status);
            expect(await booked(p.orderId)).toEqual([-500]);
            expect(await due(p.orderId)).toBe(0);
          }
          const returned = await sql(
            `select pc.captured_amount::float as taken, coalesce(pc.refunded_amount, 0)::float as given_back,
                    (select count(*)::int from payment y join refund r on r.payment_id = y.id
                      where y.payment_collection_id = pc.id and r.deleted_at is null) as refunds
               from payment_collection pc where pc.id = ?`,
            [open!.id],
          );
          expect(returned).toEqual([{ taken: more, given_back: 0, refunds: 0 }]);
        });

        it.each([
          ["staff typed", false],
          ["the gateway gave", true],
        ])(
          "a write fails halfway: nothing is saved, and the same answer again records it once (the reference %s)",
          async (_, known) => {
            const p = await unclear();
            if (known) {
              await sql(
                `update refund set metadata = jsonb_set(metadata, '{gateway}',
                   metadata -> 'gateway' || '{"state": "sent", "refund_ref_id": "RF-GW"}') where id = ?`,
                [p.refundId],
              );
            }
            const yes = { sent: true, refund_reference: "RF-500" };
            const action = known ? "payment.refund_recorded" : "payment.refund_sent_by_hand";
            const asked = calls();
            const [{ version }] = (await sql(`select version from "order" where id = ?`, [
              p.orderId,
            ])) as [Record<string, any>];
            // Every write of the answer, in the order they are made.
            for (const [table, write] of [
              ["refund", "insert"],
              ["order_transaction", "insert"],
              ["order_change", "insert"],
              ["order_change_action", "insert"],
              ["order_credit_line", "insert"],
              ["refund", "update"],
              ["audit_entry", "insert"],
            ] as const) {
              const failed = await whileBroken(table, write, () => answer(p, yes));
              expect([table, failed.status]).toEqual([table, 500]);
              expect(await refunds(p.id)).toEqual([]);
              expect(await booked(p.orderId)).toEqual([]);
              expect(await due(p.orderId)).toBe(0);
              expect(await audits(action)).toEqual([]);
              expect(await unclearList()).toMatchObject([{ id: p.refundId, amount: 500 }]);
              expect(
                await sql(
                  `select o.version, (select count(*)::int from order_change where order_id = o.id) as changes
                     from "order" o where o.id = ?`,
                  [p.orderId],
                ),
              ).toEqual([{ version, changes: 0 }]);
            }
            expect((await answer(p, yes)).status).toBe(200);
            expect(await refunds(p.id)).toMatchObject([
              { amount: "500.00", status: "succeeded", note: known ? "RF-GW" : "RF-500" },
            ]);
            expect(await booked(p.orderId)).toEqual([-500]);
            expect(await due(p.orderId)).toBe(0);
            expect(await audits(action)).toHaveLength(1);
            expect(await unclearList()).toEqual([]);
            expect(calls()).toBe(asked);
            // The rest is refunded as usual.
            expect((await post(`/admin/payments/${p.id}/refund`, { amount: 300 })).status).toBe(
              200,
            );
            expect(await booked(p.orderId)).toEqual([-500, -300]);
            expect(await due(p.orderId)).toBe(0);
          },
        );

        it("not sent, and the log entry cannot be written: still unclear, and answered again", async () => {
          const p = await unclear();
          const no = { sent: false, note: "Not there" };
          const failed = await whileBroken("audit_entry", "insert", () => answer(p, no));
          expect(failed.status).toBe(500);
          expect(await unclearList()).toHaveLength(1);
          expect((await answer(p, no)).status).toBe(200);
          expect(await audits("payment.refund_not_sent")).toHaveLength(1);
        });

        it("the server stopped while it was sent: listed once it cannot be running, and answered the same way", async () => {
          for (const wasSent of [true, false]) {
            const p = await unclear();
            // As a stop leaves it: the row still open, the note still "sending".
            await sql(
              `update refund set status = 'pending', deleted_at = null, updated_at = now(),
                      metadata = jsonb_set(metadata, '{gateway,state}', '"sending"') where id = ?`,
              [p.refundId],
            );
            expect(await unclearList()).toEqual([]);
            await sql(`update refund set updated_at = now() - interval '11 minutes' where id = ?`, [
              p.refundId,
            ]);
            expect(await unclearList()).toHaveLength(1);
            const body = wasSent
              ? { sent: true, refund_reference: "RF-1" }
              : { sent: false, note: "Not there" };
            expect((await answer(p, body)).status).toBe(200);
            expect(await refunds(p.id)).toHaveLength(wasSent ? 1 : 0);
            expect(await booked(p.orderId)).toEqual(wasSent ? [-500] : []);
            expect(await unclearList()).toEqual([]);
          }
        });

        it("on a cancelled order: answered before anything else is recorded", async () => {
          const p = await unclear();
          await sql(`update "order" set status = 'canceled' where id = ?`, [p.orderId]);
          expect((await sent(p.id, 500)).data.code).toBe("unclear");
          expect((await answer(p, { sent: true, refund_reference: "RF-1" })).status).toBe(200);
          expect(await list()).toMatchObject([{ id: p.id, amount: p.total - 500 }]);
          expect((await sent(p.id, p.total - 500)).status).toBe(200);
          expect(await list()).toEqual([]);
        });
      });

      it("a paid order short of stock, and a payment the shop could not save: listed until settled with a note", async () => {
        const { id: paymentId, ref, orderId } = await paidOrder();
        const system = { user_id: null, role: null };
        const money = { gateway: "sslcommerz", amount: "5060.00" };
        const log = (action: string, entity_type: string, entity_id: string, after: object) =>
          recordAudit(container, { actor: system, action, entity_type, entity_id, after });
        await log("order.paid_without_stock", "order", orderId, {
          ...money,
          reference: ref,
          order: 1,
          products: [{ title: "Test camera", short: 2 }],
        });
        // A payment the shop has no session of (any more), told twice: one entry.
        const { cartId } = await gatewayCart(api, container);
        const lost = { ...money, gateway: "sslcommerz" as const, ref: "LOST", reference: "LOST" };
        expect(await tellRefundNeeded({ ...lost, cart_id: cartId })).toBe(true);
        expect(await tellRefundNeeded({ ...lost, cart_id: cartId })).toBe(true);
        expect(await audits("payment.refund_needed")).toHaveLength(1);
        const later = await paidOrder();
        // The payment behind this one is saved, so its data says whether anything is left to do.
        await log("payment.refund_needed", "payment", `payses_${ref}`, {
          ...money,
          reference: ref,
        });
        const notes = async () =>
          (await api.get("/admin/unsettled-payments", { headers: owner })).data.notes;
        const open = await notes();
        expect(open).toMatchObject([
          {
            kind: "paid_without_stock",
            gateway: "SSLCOMMERZ",
            reference: ref,
            amount: 5060,
            order: { id: orderId },
            products: [{ title: "Test camera", short: 2 }],
          },
          {
            kind: "payment_not_saved",
            gateway: "SSLCOMMERZ",
            reference: "LOST",
            amount: 5060,
            customer: "Test Shopper",
            phone: "01700000000",
            order: null,
            newer_order: { id: later.orderId },
            products: [],
          },
        ]);
        const settle = (note: string, headers: object = owner) =>
          post(`/admin/unsettled-payments/notes/${open[0].id}/settle`, { note }, headers);
        const nobody = (await staffUser(container)).headers;
        expect((await settle("Called the customer", nobody)).status).toBe(403);
        expect((await settle(" ")).status).toBe(400);
        // An order short of stock needs no refund right.
        const accounts = (await staffUser(container, "accounts")).headers;
        const both = await Promise.all([settle("Called", accounts), settle("Called")]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await audits("order.paid_without_stock_settled")).toMatchObject([
          { entity_id: orderId, actor_user_id: expect.any(String), after: { note: "Called" } },
        ]);
        expect(await notes()).toMatchObject([{ reference: "LOST" }]);
        // Nothing was refunded by it.
        expect(await refunds(paymentId)).toEqual([]);
      });

      it("the order needs more than the online payment: refund only", async () => {
        const { id, total, orderId } = await paidTwice({ paid: 1, ordered: 2 });
        const before = await due(orderId);
        expect((await count(id)).data.code).toBe("does_not_fit");
        expect(await due(orderId)).toBe(before);
        expect(await list()).toMatchObject([{ id, amount: total }]);
      });

      it("a parcel already shipped with the cash to collect: refund only", async () => {
        const { id, total, orderId } = await paidTwice();
        const parcel = await pack(orderId);
        const { data } = await api.get(`/admin/orders/${orderId}?fields=*items`, {
          headers: owner,
        });
        const shipped = await post(`/admin/orders/${orderId}/fulfillments/${parcel}/shipments`, {
          items: data.order.items.map((i: any) => ({ id: i.id, quantity: i.quantity })),
          labels: [{ tracking_number: "PA123456", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });
        expect(shipped.status).toBe(200);
        expect((await count(id)).data.code).toBe("sent_out");
        expect(await due(orderId)).toBe(total);
        expect((await sent(id, total)).status).toBe(200);
      });

      it("a parcel handed over without being marked shipped: refund only, the cash payment stays", async () => {
        const { id, total, orderId } = await paidTwice();
        const parcel = await pack(orderId);
        const handed = await post(
          `/admin/orders/${orderId}/fulfillments/${parcel}/mark-as-delivered`,
        );
        expect([handed.status, handed.data.message]).toEqual([200, undefined]);
        expect((await count(id)).data.code).toBe("sent_out");
        expect(await due(orderId)).toBe(total);
        const payments = await orderPayments(container, orderId);
        expect(payments.find((p) => p.provider_id === COD_PROVIDER).canceled_at).toBeNull();
      });
    });
  },
});
