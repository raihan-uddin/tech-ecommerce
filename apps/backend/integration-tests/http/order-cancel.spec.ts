import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WorkflowManager } from "@medusajs/framework/orchestration";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  ContainerRegistrationKeys,
  generateJwtToken,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import {
  cancelOrderWorkflow,
  cancelOrderWorkflowId,
  confirmOrderEditRequestWorkflow,
  createInventoryLevelsWorkflow,
  createProductsWorkflow,
  markPaymentCollectionAsPaid,
} from "@medusajs/medusa/core-flows";
import { orderCancelToken } from "../../src/lib/order-access";
import { withOrderMetadataLock } from "../../src/lib/order-metadata";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";
import {
  blockFromError,
  customerCancelOrderWorkflow,
} from "../../src/workflows/orders/customer-cancel";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const PHONE = "01700000000";
const opts = (headers: object) => ({ headers, validateStatus: () => true });

// Customer self-cancel (issue 1554): the order's customer, or a guest through the order lookup,
// cancels before staff pack it. Medusa's cancel-order workflow releases the stock reservation.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /store/orders/:id/cancel (issue 1554)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });
      afterEach(() => {
        jest.restoreAllMocks(); // a failed test must not take the next ones with it
      });

      /** A customer's bearer headers for the store API. */
      async function customerHeaders(pk: string) {
        const container = getContainer();
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: `cancel${Date.now()}${Math.random()}@example.test` });
        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const token = generateJwtToken(
          {
            actor_id: customer.id,
            actor_type: "customer",
            auth_identity_id: "",
            app_metadata: { customer_id: customer.id },
          },
          { secret: jwtSecret, expiresIn: "1h" },
        );
        return {
          customer,
          headers: { authorization: `Bearer ${token}`, "x-publishable-api-key": pk },
        };
      }

      /** A stocked product (5 at the first location) and a COD order of 2, owned by a customer. */
      async function setup() {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        // Like the catalogue import: the default shipping profile and tracked stock.
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: `Stocked camera ${Date.now()}`,
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 3500 }],
                  },
                ],
              },
            ],
          },
        });
        const variantId = result[0]!.variants[0]!.id;
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variantId },
        });
        const inventoryItemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        // 5 at every showroom: the order reserves at the delivery option's location.
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: seeded.locationIds.map((location_id) => ({
              inventory_item_id: inventoryItemId,
              location_id,
              stocked_quantity: 5,
            })),
          },
        });
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: null,
          variantId,
          quantity: 2,
        }).catch((err: { response?: { data?: unknown } }) => {
          throw new Error(`checkout: ${JSON.stringify(err.response?.data)}`);
        });
        const pk = placed.seeded.publishableKey;
        const owner = await customerHeaders(pk);
        await container
          .resolve(Modules.ORDER)
          .updateOrders(placed.order.id, { customer_id: owner.customer.id });
        const order = placed.order;
        return {
          order,
          pk,
          owner,
          cancel: (headers: object, body: object = {}, id = order.id) =>
            api.post(`/store/orders/${id}/cancel`, body, opts(headers)),
          pack: (headers: object) =>
            api.post(`/admin/orders/${order.id}/tracking`, { packed: true }, opts(headers)),
          reserved: async () => {
            const levels = await container
              .resolve(Modules.INVENTORY)
              .listInventoryLevels({ inventory_item_id: inventoryItemId });
            return levels.reduce((n, l) => n + Number(l.reserved_quantity), 0);
          },
          saved: async () =>
            container
              .resolve(Modules.ORDER)
              .retrieveOrder(order.id, { select: ["status", "metadata"] }),
          updatedAt: async () =>
            (
              await container
                .resolve(Modules.ORDER)
                .retrieveOrder(order.id, { select: ["updated_at"] })
            ).updated_at as Date,
          lookup: () =>
            api.post(
              "/store/orders/lookup",
              { display_id: order.display_id, phone: PHONE },
              opts({ "x-publishable-api-key": pk, "x-forwarded-for": "203.0.113.20" }),
            ),
        };
      }

      const audits = (action: string, id: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action, entity_id: id });

      it("the customer cancels their own order: stock comes back, audited, staff told", async () => {
        const container = getContainer();
        const { order, owner, cancel, reserved, saved } = await setup();
        const ownerStaff = await staffUser(container, "owner");
        expect(
          (
            await api.post(
              "/admin/settings/order_alerts",
              { value: { emails: ["orders@example.test"] } },
              opts(ownerStaff.headers),
            )
          ).status,
        ).toBe(200);
        expect(await reserved()).toBe(2);
        const before = await api.get(`/store/orders/${order.id}/tracking`, opts(owner.headers));
        expect(before.data.order).toMatchObject({ status: "placed", can_cancel: true });

        const res = await cancel(owner.headers, { reason: "  Ordered twice by mistake  " });
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.data).toEqual({ order: { id: order.id, status: "canceled" } });

        expect(await reserved()).toBe(0);
        const after = await saved();
        expect(after.status).toBe("canceled");
        expect(after.metadata?.customer_cancel).toEqual({
          at: expect.any(String),
          by: "customer",
          reason: "Ordered twice by mistake",
          outcome: "cancelled",
        });
        const tracked = await api.get(`/store/orders/${order.id}/tracking`, opts(owner.headers));
        expect(tracked.data.order).toMatchObject({ status: "canceled", can_cancel: false });
        // The store order never shows the cancel record (order-privacy allowlist).
        const own = await api.get(`/store/orders/${order.id}`, opts(owner.headers));
        expect(own.status).toBe(200);
        expect(JSON.stringify(own.data)).not.toContain("customer_cancel");

        // Audited as the shopper, without IP, browser or the reason text.
        const [entry, ...rest] = await audits("order.customer_cancel", order.id);
        expect(rest).toHaveLength(0);
        expect(entry).toMatchObject({
          actor_user_id: null,
          actor_role: "customer",
          ip: null,
          user_agent: null,
          entity_type: "order",
          after: { by: "customer", outcome: "cancelled", reason_given: true },
        });
        expect(JSON.stringify(entry)).not.toContain("Ordered twice");

        // Staff alert queued to the order-alert address.
        const notes = (await container
          .resolve(Modules.NOTIFICATION)
          .listNotifications({ resource_id: order.id })) as unknown as {
          to: string;
          template: string;
        }[];
        expect(notes).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              to: "orders@example.test",
              template: "staff-customer-cancel",
            }),
          ]),
        );

        // A second try: already cancelled.
        const again = await cancel(owner.headers);
        expect(again.status).toBe(409);
        expect(again.data).toMatchObject({ code: "order_not_cancellable", reason: "canceled" });
      });

      it("refused with 409 once packed; nothing changes", async () => {
        const container = getContainer();
        const { order, owner, cancel, pack, reserved, saved } = await setup();
        const warehouse = await staffUser(container, "warehouse_stock");
        expect((await pack(warehouse.headers)).status).toBe(200);
        const res = await cancel(owner.headers, { reason: "Too late" });
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "order_not_cancellable", reason: "packed" });
        expect(await reserved()).toBe(2);
        const after = await saved();
        expect(after.status).toBe("pending");
        expect(after.metadata).not.toHaveProperty("customer_cancel");
        expect(await audits("order.customer_cancel", order.id)).toHaveLength(0);
      });

      it("refused with 409 once a fulfilment exists (shipped, picked up …)", async () => {
        const container = getContainer();
        const { order, owner, cancel } = await setup();
        const manager = await staffUser(container, "order_manager");
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: order.id },
        });
        const items = (
          data[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const f = await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items },
          opts(manager.headers),
        );
        expect(f.status).toBe(200);
        const res = await cancel(owner.headers);
        expect(res.status).toBe(409);
        expect(res.data.reason).toBe("packed");
      });

      it("another customer's order, no session and a bad token all get 404", async () => {
        const { order, pk, cancel, saved, reserved, updatedAt } = await setup();
        const other = await customerHeaders(pk);
        const store = { "x-publishable-api-key": pk };
        const at = await updatedAt();
        const answers = [
          await cancel(other.headers),
          await cancel(store),
          await cancel({ ...store, "x-order-cancel-token": "123.abc" }),
          await cancel({ ...store, "x-order-cancel-token": orderCancelToken("order_other", at) }),
          // Expired.
          await cancel({ ...store, "x-order-cancel-token": orderCancelToken(order.id, at, 0) }),
          await cancel(other.headers, {}, "order_does_not_exist"),
        ];
        for (const res of answers) {
          expect(res.status).toBe(404);
          expect(res.data).toEqual({ type: "not_found", message: "Order not found" });
        }
        expect((await saved()).status).toBe("pending");
        expect(await reserved()).toBe(2);
      });

      it("a guest cancels with the token from the order lookup", async () => {
        const container = getContainer();
        const { order, pk, cancel, lookup, reserved, saved } = await setup();
        const stale = await lookup();
        expect(stale.status).toBe(200);
        expect(stale.data.order.cancel.order_id).toBe(order.id);
        // Any change to the order ends the token (security review L2): look it up again.
        await container
          .resolve(Modules.ORDER)
          .updateOrders(order.id, { metadata: { some_staff_key: "changed" } });
        const guest = (token: string) =>
          cancel({ "x-publishable-api-key": pk, "x-order-cancel-token": token }, { reason: null });
        expect((await guest(stale.data.order.cancel.token)).status).toBe(404);
        const found = await lookup();
        const res = await guest(found.data.order.cancel.token);
        expect(res.status).toBe(200);
        expect(await reserved()).toBe(0);
        expect((await saved()).metadata?.customer_cancel).toMatchObject({
          by: "guest",
          reason: null,
        });
        const [entry] = await audits("order.customer_cancel", order.id);
        expect(entry?.after).toEqual({ by: "guest", outcome: "cancelled", reason_given: false });
        // The lookup now shows it cancelled, with no cancel token.
        const later = await lookup();
        expect(later.data.order).toMatchObject({
          status: "canceled",
          can_cancel: false,
          cancel: null,
        });
      });

      it("rejects a bad body (400) and is rate-limited per IP", async () => {
        const { owner, cancel, saved } = await setup();
        for (const body of [{ reason: "x".repeat(501) }, { reason: 5 }, { other: true }]) {
          expect((await cancel(owner.headers, body)).status).toBe(400);
        }
        expect((await saved()).status).toBe("pending");
        resetRateLimits();
        const ip = { ...owner.headers, "x-forwarded-for": "203.0.113.77" };
        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) {
          statuses.push((await cancel(ip, { reason: "x".repeat(501) })).status);
        }
        expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
        expect(statuses[10]).toBe(429);
      });

      const sql = async (text: string, bindings: unknown[] = []) =>
        (
          await (
            getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw(s: string, b: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
            }
          ).raw(text, bindings)
        ).rows;

      /** Everything a refused cancel must leave alone. */
      const trace = async (id: string) => ({
        order: await sql(`select status, customer_id, email, metadata from "order" where id = ?`, [
          id,
        ]),
        payments: await sql(
          `select p.id, p.canceled_at, p.captured_at, pc.status,
                  (select count(*)::int from refund r where r.payment_id = p.id) as refunds
             from order_payment_collection opc
             join payment_collection pc on pc.id = opc.payment_collection_id
             join payment p on p.payment_collection_id = pc.id
            where opc.order_id = ?`,
          [id],
        ),
        ledger: await sql(`select id from order_transaction where order_id = ? order by id`, [id]),
        changes: await sql(
          `select id, status from order_change where order_id = ? and deleted_at is null order by id`,
          [id],
        ),
      });
      const paymentOf = async (id: string) => (await trace(id)).payments[0]!.id as string;

      /** The two queries of the runbook, as staff paste them. */
      const halfDone = async () => {
        const doc = readFileSync(
          join(__dirname, "../../../../docs/runbooks/half-cancelled-orders.md"),
          "utf8",
        );
        const queries = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)].map((q) => q[1]!);
        expect(queries).toHaveLength(2);
        const [refunds, payments] = [await sql(queries[0]!), await sql(queries[1]!)];
        const ids = (rows: Record<string, unknown>[]) => rows.map((r) => Number(r.display_id));
        return { refunds: ids(refunds), payments: ids(payments) };
      };

      const collectionOf = async (id: string) =>
        (
          await sql(
            `select pc.id, pc.status, pc.amount::float8 as amount,
                    pc.authorized_amount::float8 as authorized
               from order_payment_collection opc
               join payment_collection pc on pc.id = opc.payment_collection_id
              where opc.order_id = ?`,
            [id],
          )
        )[0]!;

      it("a cancel by staff or the customer that is undone leaves the order payable, with no refund", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        for (const by of ["staff", "customer"]) {
          resetRateLimits();
          const { order, owner, cancel, reserved, saved } = await setup();
          const stop = () =>
            by === "staff"
              ? api.post(`/admin/orders/${order.id}/cancel`, {}, opts(staff))
              : cancel(owner.headers);
          const pay = (id: string) => api.post(`/admin/payments/${id}/capture`, {}, opts(staff));
          const old = await paymentOf(order.id);
          const { amount } = await collectionOf(order.id);
          // The last step of Medusa's cancel fails, after it closed the payment.
          const failing = jest
            .spyOn(container.resolve(Modules.ORDER), "cancel")
            .mockRejectedValueOnce(new Error("database is away"));
          expect((await stop()).status).toBe(500);
          expect(failing).toHaveBeenCalledTimes(1);
          failing.mockRestore();

          const undone = await saved();
          expect(undone.status).toBe("pending");
          expect(undone.metadata).not.toHaveProperty("customer_cancel");
          expect(await reserved()).toBe(2);
          expect(await collectionOf(order.id)).toMatchObject({
            status: "authorized",
            amount,
            authorized: amount,
          });
          const { payments } = await trace(order.id);
          expect(payments).toHaveLength(2);
          const open = payments.find((p) => p.id !== old)!;
          expect(open).toMatchObject({ canceled_at: null, captured_at: null });
          expect(await halfDone()).toEqual({ refunds: [], payments: [] });

          if (by === "staff") {
            // The money comes in at the door, once and in full.
            expect((await pay(old)).status).toBe(400);
            expect((await pay(open.id as string)).status).toBe(200);
            const paid = await trace(order.id);
            expect(await collectionOf(order.id)).toMatchObject({ status: "completed" });
            expect(paid.payments.map((p) => p.refunds)).toEqual([0, 0]);
            expect(paid.ledger).toHaveLength(1);
          } else {
            // Cancelling again works, and closes the new payment too.
            const again = await stop();
            expect(again.status).toBe(200);
            const now = await trace(order.id);
            expect(now.order[0]).toMatchObject({ status: "canceled" });
            expect(now.payments.every((p) => p.canceled_at && !p.refunds)).toBe(true);
          }
        }
      });

      /**
       * An order that an earlier release edited: the quantity is 1, its payment is closed and a new
       * amount is due without a payment. Confirmed by Medusa's workflow, not our route, which opens
       * the payment again (issue 1845, cod-open-payment.spec.ts).
       */
      const lowerQuantity = async (
        order: { id: string },
        post: (p: string, body?: object) => Promise<{ status: number }>,
      ) => {
        const [item] = await sql(`select item_id from order_item where order_id = ?`, [order.id]);
        const edit = `/admin/order-edits/${order.id}`;
        for (const [path, body] of [
          ["/admin/order-edits", { order_id: order.id }],
          [`${edit}/items/item/${item!.item_id}`, { quantity: 1 }],
          [`${edit}/request`, {}],
        ] as const) {
          expect((await post(path, body)).status).toBe(200);
        }
        await confirmOrderEditRequestWorkflow(getContainer()).run({
          input: { order_id: order.id, confirmed_by: "" },
        });
      };
      const collectionsOf = (id: string) =>
        sql(
          `select pc.id, pc.status, pc.amount::float8 as amount
             from order_payment_collection opc
             join payment_collection pc on pc.id = opc.payment_collection_id
            where opc.order_id = ? order by pc.id`,
          [id],
        );

      it("an edited order whose cancel is undone can still be marked as paid", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff));
        const { order, reserved } = await setup();
        await lowerQuantity(order, post);
        const collections = () => collectionsOf(order.id);
        const before = await collections();
        const due = before.filter((c) => c.status === "not_paid");
        expect(due).toHaveLength(1);
        const { payments } = await trace(order.id);
        expect(payments.every((p) => p.canceled_at)).toBe(true); // nothing to capture

        const failing = jest
          .spyOn(container.resolve(Modules.ORDER), "cancel")
          .mockRejectedValueOnce(new Error("database is away"));
        expect((await post(`/admin/orders/${order.id}/cancel`)).status).toBe(500);
        failing.mockRestore();
        expect(await collections()).toEqual(before);
        expect(await reserved()).toBe(1);

        const paid = await post(`/admin/payment-collections/${due[0]!.id}/mark-as-paid`, {
          order_id: order.id,
        });
        expect(paid.status).toBe(200);
        const now = await trace(order.id);
        expect(now.order[0]).toMatchObject({ status: "pending" });
        expect(now.payments.filter((p) => p.captured_at)).toHaveLength(1);
        expect(now.payments.every((p) => !p.refunds)).toBe(true);
      });

      it("a repair that keeps failing is logged with the order number, and the rest is still undone", async () => {
        const container = getContainer();
        const { order, owner, cancel, reserved, saved } = await setup();
        const down = () => Promise.reject(new Error("database is away"));
        const failing = jest.spyOn(container.resolve(Modules.ORDER), "cancel");
        failing.mockImplementationOnce(down);
        const authorize = jest.spyOn(container.resolve(Modules.PAYMENT), "authorizePaymentSession");
        authorize.mockImplementation(down);
        const error = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "error");
        expect((await cancel(owner.headers)).status).toBe(500);
        expect(authorize).toHaveBeenCalledTimes(3);
        const logged = error.mock.calls.map(([m]) => String(m));
        for (const spy of [failing, authorize, error]) spy.mockRestore();
        expect(
          logged.filter((m) => m.includes(`ORDER #${order.display_id} CANNOT BE PAID`)),
        ).toEqual([expect.stringContaining(order.id)]);
        // The text infra/scripts/log-alerts.sh emails the owner about, with the record id only.
        expect(logged.filter((m) => m.includes("[jobs] ALERT"))).toEqual([
          `[jobs] ALERT order cannot be paid after an undone cancel: ids=${order.id}`,
        ]);
        const undone = await saved();
        expect(undone.status).toBe("pending");
        expect(undone.metadata).not.toHaveProperty("customer_cancel");
        expect(await reserved()).toBe(2);
        // The runbook's second query lists it.
        expect(await halfDone()).toEqual({ refunds: [], payments: [order.display_id] });
      });

      it("money that arrives while an undone cancel runs is never asked for again", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff));
        const module = container.resolve(Modules.PAYMENT);
        // Right after Medusa checked the order, before it closes the payments.
        const check = (
          WorkflowManager.getWorkflow(cancelOrderWorkflowId) as unknown as {
            handlers_: Map<string, { invoke: (x: unknown) => Promise<unknown> }>;
          }
        ).handlers_.get("cancel-validate-order")!;
        const real = check.invoke;
        for (const edited of [false, true]) {
          const { order } = await setup();
          if (edited) await lowerQuantity(order, post);
          const due = (await collectionsOf(order.id)).find((c) => c.status !== "canceled")!;
          const count = (await trace(order.id)).payments.length;
          check.invoke = async (x) => {
            const result = await real(x);
            check.invoke = real;
            if (edited) {
              await markPaymentCollectionAsPaid(container).run({
                input: { payment_collection_id: due.id as string, order_id: order.id },
              });
            } else {
              await module.capturePayment({ payment_id: await paymentOf(order.id) });
            }
            return result;
          };
          const failing = jest
            .spyOn(container.resolve(Modules.ORDER), "cancel")
            .mockRejectedValueOnce(new Error("database is away"));
          const res = await post(`/admin/orders/${order.id}/cancel`);
          check.invoke = real;
          failing.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);

          const now = await trace(order.id);
          expect(now.order[0]).toMatchObject({ status: "pending" });
          expect(now.payments).toHaveLength(count + (edited ? 1 : 0)); // the money itself, no more
          expect(now.payments.filter((p) => p.captured_at)).toHaveLength(1);
          expect(now.payments.filter((p) => !p.captured_at && !p.canceled_at)).toEqual([]);
          expect(now.payments.every((p) => !p.refunds)).toBe(true);
          const after = (await collectionsOf(order.id)).find((c) => c.id === due.id)!;
          expect(after.status).not.toBe("not_paid");
          const again = await post(`/admin/payment-collections/${due.id}/mark-as-paid`, {
            order_id: order.id,
          });
          expect(again.status).toBeGreaterThanOrEqual(400);
          // Staff try to take every payment of the order: the money stays taken once.
          for (const p of now.payments) await post(`/admin/payments/${p.id}/capture`);
          const captured = await sql(
            `select c.amount::float8 as amount from capture c join payment p on p.id = c.payment_id
              where p.payment_collection_id = ?`,
            [due.id],
          );
          expect(captured).toEqual([{ amount: due.amount }]);
        }
      });

      it("after a repair that failed for good, a second undone cancel makes the order payable", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff));
        const module = container.resolve(Modules.PAYMENT);
        const down = () => Promise.reject(new Error("database is away"));
        for (const edited of [false, true]) {
          const { order } = await setup();
          if (edited) await lowerQuantity(order, post);
          const due = (await collectionsOf(order.id)).find((c) => c.status !== "canceled")!;
          /** An undone cancel; how often its "cannot be paid" was logged. */
          const undone = async () => {
            const failing = jest
              .spyOn(container.resolve(Modules.ORDER), "cancel")
              .mockImplementationOnce(down);
            const error = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "error");
            expect((await post(`/admin/orders/${order.id}/cancel`)).status).toBe(500);
            const logged = error.mock.calls.filter(([m]) => String(m).includes("CANNOT BE PAID"));
            failing.mockRestore();
            error.mockRestore();
            return logged.length;
          };
          // Only the repair's own write fails: Medusa's cancel writes collections too.
          const update = module.updatePaymentCollections.bind(module) as (
            ...a: unknown[]
          ) => Promise<never>;
          const broken = edited
            ? jest
                .spyOn(module, "updatePaymentCollections")
                .mockImplementation(((...args: unknown[]) =>
                  (args[1] as { status?: string } | undefined)?.status === "not_paid"
                    ? down()
                    : update(...args)) as never)
            : jest.spyOn(module, "authorizePaymentSession").mockImplementation(down);
          expect(await undone()).toBe(1);
          expect(await undone()).toBe(1); // still broken: said again
          broken.mockRestore();
          expect(await undone()).toBe(0);

          const { payments } = await trace(order.id);
          const open = payments.filter((p) => !p.canceled_at);
          expect(open).toHaveLength(edited ? 0 : 1);
          const paid = edited
            ? await post(`/admin/payment-collections/${due.id}/mark-as-paid`, {
                order_id: order.id,
              })
            : await post(`/admin/payments/${open[0]!.id}/capture`);
          expect(paid.status).toBe(200);
          const now = await trace(order.id);
          expect(now.payments.filter((p) => p.captured_at)).toHaveLength(1);
          // Paid: a later undone cancel opens nothing.
          expect(now.payments.filter((p) => !p.captured_at && !p.canceled_at)).toEqual([]);
        }
      });

      it("authorising a payment session: only for a session of that order, and under its lock", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const [mine, other] = [(await setup()).order, (await setup()).order];
        const module = container.resolve(Modules.PAYMENT);
        const waiting = async (id: string) => {
          const session = await module.createPaymentSession((await collectionOf(id)).id as string, {
            provider_id: COD_PROVIDER,
            amount: 100,
            currency_code: "bdt",
            data: {},
          });
          await sql(`update payment_session set status = 'pending_authorization' where id = ?`, [
            session.id,
          ]);
          return session.id;
        };
        const authorise = (id: string, payment_session_id?: string) =>
          api.post(
            `/admin/orders/${id}/payment-sessions/authorize`,
            { payment_session_id },
            opts(staff),
          );
        const [own, foreign] = [await waiting(mine.id), await waiting(other.id)];
        const before = [await trace(mine.id), await trace(other.id)];
        expect((await authorise(mine.id, foreign)).status).toBe(404);
        expect((await authorise(mine.id, "payses_none")).status).toBe(404);
        expect((await authorise(mine.id)).status).toBe(400);
        expect([await trace(mine.id), await trace(other.id)]).toEqual(before);

        // While the order's lock is held, nothing is authorised.
        let request!: ReturnType<typeof authorise>;
        await withOrderMetadataLock(container, mine.id, async () => {
          request = authorise(mine.id, own);
          await new Promise((r) => setTimeout(r, 1500));
          expect(await trace(mine.id)).toEqual(before[0]);
        });
        expect((await request).status).toBe(200);
        expect((await trace(mine.id)).payments).toHaveLength(2);
      });

      it("the repair never touches a gateway payment, captured or not", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const module = container.resolve(Modules.PAYMENT);
        for (const captured of [true, false]) {
          const { order } = await setup();
          const gateway = await paymentOf(order.id);
          if (captured) {
            const res = await api.post(`/admin/payments/${gateway}/capture`, {}, opts(staff));
            expect(res.status).toBe(200);
          }
          // As an online payment, with 100 more due in cash.
          await sql(`update payment set provider_id = 'pp_sslcommerz_default' where id = ?`, [
            gateway,
          ]);
          await sql(
            `update payment_session set provider_id = 'pp_sslcommerz_default'
              where id = (select payment_session_id from payment where id = ?)`,
            [gateway],
          );
          const session = await module.createPaymentSession(
            (await collectionOf(order.id)).id as string,
            { provider_id: COD_PROVIDER, amount: 100, currency_code: "bdt", data: {} },
          );
          const cash = (await module.authorizePaymentSession(session.id, {}))!;
          const row = async () => ({
            session: await sql(
              `select * from payment_session where id = (select payment_session_id from payment where id = ?)`,
              [gateway],
            ),
            // Medusa's own cancel closes an uncaptured payment; with money taken it is refused.
            payment: captured && (await sql(`select * from payment where id = ?`, [gateway])),
          });
          const before = await row();
          expect(before.session).toHaveLength(1);
          const opened = jest.spyOn(module, "createPaymentSession");
          const failing = jest
            .spyOn(container.resolve(Modules.ORDER), "cancel")
            .mockRejectedValue(new Error("database is away"));
          const res = await api.post(`/admin/orders/${order.id}/cancel`, {}, opts(staff));
          failing.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);

          expect(await row()).toEqual(before);
          if (captured) {
            expect(res.status).toBe(409);
            expect(opened).not.toHaveBeenCalled();
            opened.mockRestore();
            const { payments } = await trace(order.id);
            expect(payments).toHaveLength(2);
            expect(payments.every((p) => !p.canceled_at && !p.refunds)).toBe(true);
            continue;
          }
          expect(opened.mock.calls.map(([, input]) => input.provider_id)).toEqual([COD_PROVIDER]);
          opened.mockRestore();
          const { order: now, payments } = await trace(order.id);
          expect(now[0]).toMatchObject({ status: "pending" });
          expect(payments).toHaveLength(3); // the gateway's, the closed cash one and its successor
          const open = payments.filter((p) => ![gateway, cash.id].includes(p.id as string));
          expect(open).toEqual([
            expect.objectContaining({ canceled_at: null, captured_at: null, refunds: 0 }),
          ]);
          const [added] = await sql(`select provider_id, amount::int from payment where id = ?`, [
            open[0]!.id,
          ]);
          expect(added).toEqual({ provider_id: COD_PROVIDER, amount: 100 });
        }
      });

      it("staff cancel with a change open: 409 and nothing written; then staff refund the paid order and cancel it, and the ledger agrees", async () => {
        const { order, reserved } = await setup();
        const staff = (await staffUser(getContainer(), "owner")).headers;
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff));
        const cancelIt = () => post(`/admin/orders/${order.id}/cancel`);
        expect((await post("/admin/order-edits", { order_id: order.id })).status).toBe(200);

        for (const paid of [false, true]) {
          if (paid) {
            const payment = await paymentOf(order.id);
            expect((await post(`/admin/payments/${payment}/capture`)).status).toBe(200);
          }
          const before = await trace(order.id);
          const res = await cancelIt();
          expect(res.status).toBe(409);
          expect(res.data).toMatchObject({ code: "order_change_open" });
          expect(await trace(order.id)).toEqual(before);
          expect(await reserved()).toBe(2);
        }

        expect((await api.delete(`/admin/order-edits/${order.id}`, opts(staff))).status).toBe(200);
        // Staff decide on the refund, then cancel: the cancel itself refunds nothing.
        const payment = await paymentOf(order.id);
        const { rest } = (
          await sql("select amount - 100 as rest from payment where id = ?", [payment])
        )[0]!;
        for (const amount of [100, Number(rest)]) {
          expect((await post(`/admin/payments/${payment}/refund`, { amount })).status).toBe(200);
          expect(await halfDone()).toEqual({ refunds: [], payments: [] });
        }
        const refunded = await trace(order.id);
        expect(refunded.payments[0]).toMatchObject({ refunds: 2 });
        expect(refunded.ledger).toHaveLength(3); // the capture and the two refunds
        expect((await cancelIt()).status).toBe(200);
        const after = await trace(order.id);
        expect(after.order[0]).toMatchObject({ status: "canceled" });
        expect(after.payments[0]).toMatchObject({ refunds: 2 });
        expect(after.ledger).toEqual(refunded.ledger);
        expect(await reserved()).toBe(0);
        expect(await halfDone()).toEqual({ refunds: [], payments: [] });
      });

      it("a customer's cancel of a cash-on-delivery order with a change open: 'please call us', payment kept", async () => {
        const { order, owner, cancel, reserved } = await setup();
        const staff = (await staffUser(getContainer(), "owner")).headers;
        expect(
          (await api.post("/admin/order-edits", { order_id: order.id }, opts(staff))).status,
        ).toBe(200);
        const before = await trace(order.id);
        expect(before.payments).toEqual([expect.objectContaining({ canceled_at: null })]);

        const res = await cancel(owner.headers, { reason: "Changed my mind" });
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({
          code: "order_not_cancellable",
          reason: "change_open",
          message: "We are already processing a change on this order. Please call us.",
        });
        expect(await trace(order.id)).toEqual(before);
        expect(await reserved()).toBe(2);
        expect(await audits("order.customer_cancel", order.id)).toHaveLength(0);

        expect((await api.delete(`/admin/order-edits/${order.id}`, opts(staff))).status).toBe(200);
        expect((await cancel(owner.headers)).status).toBe(200);
        expect((await trace(order.id)).order[0]).toMatchObject({ status: "canceled" });
      });

      it("a transfer to a guest with a change open: 409 and nothing written; then it works", async () => {
        const { order } = await setup();
        const staff = (await staffUser(getContainer(), "owner")).headers;
        const transfer = () =>
          api.post(
            `/admin/orders/${order.id}/transfer/guest`,
            { email: "guest@example.test" },
            opts(staff),
          );
        expect(
          (await api.post("/admin/order-edits", { order_id: order.id }, opts(staff))).status,
        ).toBe(200);
        const before = await trace(order.id);
        const res = await transfer();
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "order_change_open" });
        expect(await trace(order.id)).toEqual(before);
        expect((await api.delete(`/admin/order-edits/${order.id}`, opts(staff))).status).toBe(200);
        expect((await transfer()).status).toBe(200);
        expect((await trace(order.id)).order[0]).toMatchObject({ email: "guest@example.test" });
      });

      it("an edit that begins while a cancel runs: exactly one wins, never half of each", async () => {
        const staff = (await staffUser(getContainer(), "owner")).headers;
        for (const by of ["customer", "staff"]) {
          for (const cancelFirst of [true, false]) {
            resetRateLimits();
            const { order, owner, cancel } = await setup();
            const begin = () => api.post("/admin/order-edits", { order_id: order.id }, opts(staff));
            const stop = () =>
              by === "customer"
                ? cancel(owner.headers)
                : api.post(`/admin/orders/${order.id}/cancel`, {}, opts(staff));
            const [cancelled, edit] = cancelFirst
              ? await Promise.all([stop(), begin()])
              : (await Promise.all([begin(), stop()])).reverse();
            const now = await trace(order.id);
            const open = now.changes.filter((c) => c.status === "pending").length;
            expect([200, 409]).toContain(cancelled!.status);
            if (cancelled!.status === 200) {
              expect(edit!.status).toBe(400);
              expect(now.order[0]).toMatchObject({ status: "canceled" });
              expect(open).toBe(0);
            } else {
              expect(edit!.status).toBe(200);
              expect(now.order[0]).toMatchObject({ status: "pending" });
              expect(now.payments[0]).toMatchObject({ canceled_at: null });
              expect(open).toBe(1);
            }
          }
        }
        expect(await halfDone()).toEqual({ refunds: [], payments: [] });
      });

      it("a capture that lands while the customer cancels never becomes a refund", async () => {
        const staff = (await staffUser(getContainer(), "owner")).headers;
        for (const cancelFirst of [true, false]) {
          const { order, owner, cancel } = await setup();
          const payment = await paymentOf(order.id);
          const capture = () => api.post(`/admin/payments/${payment}/capture`, {}, opts(staff));
          const stop = () => cancel(owner.headers);
          const [cancelled, captured] = cancelFirst
            ? await Promise.all([stop(), capture()])
            : (await Promise.all([capture(), stop()])).reverse();
          const now = await trace(order.id);
          expect(now.payments[0]).toMatchObject({ refunds: 0 });
          if (cancelled!.status === 200) {
            expect(captured!.status).toBeGreaterThanOrEqual(400);
            expect(now.order[0]).toMatchObject({ status: "canceled" });
            expect(now.payments[0]).toMatchObject({ captured_at: null });
          } else {
            expect(cancelled!.data).toMatchObject({ reason: "paid_online" });
            expect(captured!.status).toBe(200);
            expect(now.order[0]).toMatchObject({ status: "pending" });
          }
        }
      });

      it("money that arrives after the cancel's own check: the cancel stops, and no refund is even tried", async () => {
        const container = getContainer();
        const payments = container.resolve(Modules.PAYMENT);
        const refunds = jest.spyOn(payments, "refundPayment");
        const step = (
          WorkflowManager.getWorkflow(cancelOrderWorkflowId)!.handlers_ as unknown as Map<
            string,
            { invoke: (args: unknown) => Promise<unknown> }
          >
        ).get("cancel-validate-order")!;
        const checked = step.invoke;
        const staff = (await staffUser(container, "owner")).headers;
        for (const byCustomer of [true, false]) {
          const { order, owner, cancel } = await setup();
          const payment = await paymentOf(order.id);
          step.invoke = async (args) => {
            const result = await checked(args);
            await payments.capturePayment({ payment_id: payment });
            return result;
          };
          const res = await (
            byCustomer
              ? cancel(owner.headers)
              : api.post(`/admin/orders/${order.id}/cancel`, {}, opts(staff))
          ).finally(() => (step.invoke = checked));
          expect(res.status).toBeGreaterThanOrEqual(400);
          const now = await trace(order.id);
          expect(now.order[0]).toMatchObject({ status: "pending" });
          expect(now.payments[0]).toMatchObject({ refunds: 0 });
          expect(now.payments[0]!.captured_at).toBeTruthy();
        }
        expect(refunds).not.toHaveBeenCalled();
        refunds.mockRestore();
      });

      it("an order edited before payment, paid while the customer cancels: never a refund", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const refunds = jest.spyOn(container.resolve(Modules.PAYMENT), "refundPayment");
        const post = async (path: string, body: object = {}) => {
          const res = await api.post(path, body, opts(staff));
          expect(res.status).toBe(200);
          return res.data;
        };
        for (const [cancelFirst, earlierRelease] of [
          [true, true],
          [false, true],
          [true, false],
          [false, false],
        ]) {
          resetRateLimits();
          const { order, owner, cancel } = await setup();
          const { items } = await container
            .resolve(Modules.ORDER)
            .retrieveOrder(order.id, { relations: ["items"] });
          await post("/admin/order-edits", { order_id: order.id });
          await post(`/admin/order-edits/${order.id}/items/item/${items![0]!.id}`, { quantity: 3 });
          await post(`/admin/order-edits/${order.id}/request`);
          let pay: () => Promise<{ status: number }>;
          if (earlierRelease) {
            await confirmOrderEditRequestWorkflow(container).run({
              input: { order_id: order.id, confirmed_by: "" },
            });
            // Medusa asks for the money in a collection that has no payment yet.
            const open = await sql(
              `select pc.id from order_payment_collection opc
                 join payment_collection pc on pc.id = opc.payment_collection_id
                where opc.order_id = ? and opc.deleted_at is null and pc.status = 'not_paid'
                  and not exists (select 1 from payment p where p.payment_collection_id = pc.id)`,
              [order.id],
            );
            expect(open).toHaveLength(1);
            pay = () =>
              api.post(
                `/admin/payment-collections/${open[0]!.id}/mark-as-paid`,
                { order_id: order.id },
                opts(staff),
              );
          } else {
            // Our route opens the cash payment for the new total (issue 1845).
            await post(`/admin/order-edits/${order.id}/confirm`);
            const open = (await trace(order.id)).payments.filter((p) => !p.canceled_at);
            expect(open).toHaveLength(1);
            pay = () => api.post(`/admin/payments/${open[0]!.id}/capture`, {}, opts(staff));
          }
          const stop = () => cancel(owner.headers);
          const [cancelled, paid] = cancelFirst
            ? await Promise.all([stop(), pay()])
            : (await Promise.all([pay(), stop()])).reverse();
          const now = await trace(order.id);
          const taken = now.payments.filter((p) => p.captured_at);
          if (cancelled!.status === 200) {
            expect(paid!.status).toBeGreaterThanOrEqual(400);
            expect(now.order[0]).toMatchObject({ status: "canceled" });
            expect(taken).toHaveLength(0);
          } else {
            expect(cancelled!.data).toMatchObject({ reason: "paid_online" });
            expect(paid!.status).toBe(200);
            expect(now.order[0]).toMatchObject({ status: "pending" });
            expect(taken).toHaveLength(1);
          }
          expect(now.payments.every((p) => p.refunds === 0)).toBe(true);
        }
        expect(refunds).not.toHaveBeenCalled();
        refunds.mockRestore();
      });

      it("the runbook's queries list orders an earlier release left half done", async () => {
        const container = getContainer();
        const staff = (await staffUser(container, "owner")).headers;
        const unpaid = await setup();
        const paid = await setup();
        const payment = await paymentOf(paid.order.id);
        expect((await api.post(`/admin/payments/${payment}/capture`, {}, opts(staff))).status).toBe(
          200,
        );
        expect(await halfDone()).toEqual({ refunds: [], payments: [] });
        // Core's cancel without our guard, with an edit open: what used to happen.
        for (const { order } of [unpaid, paid]) {
          await api.post("/admin/order-edits", { order_id: order.id }, opts(staff));
          await expect(
            cancelOrderWorkflow(container).run({ input: { order_id: order.id } }),
          ).rejects.toBeDefined();
        }
        // The paid one now stops before anything is written, so its old refund row is made here.
        expect(await halfDone()).toEqual({
          refunds: [],
          payments: [unpaid.order.display_id],
        });
        const payments = container.resolve(Modules.PAYMENT) as unknown as {
          createRefunds: (data: object) => Promise<unknown>;
        };
        await payments.createRefunds({ payment, amount: 100, status: "succeeded" });
        expect(await halfDone()).toEqual({
          refunds: [paid.order.display_id],
          payments: [unpaid.order.display_id],
        });
      });

      it("a captured online payment is not refunded automatically: staff are asked", async () => {
        const container = getContainer();
        const { order, owner, cancel, saved, reserved } = await setup();
        const manager = await staffUser(container, "manager");
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["payment_collections.payments.id"],
          filters: { id: order.id },
        });
        const paymentId = (
          data[0] as unknown as { payment_collections: { payments: { id: string }[] }[] }
        ).payment_collections[0]!.payments[0]!.id;
        expect(
          (await api.post(`/admin/payments/${paymentId}/capture`, {}, opts(manager.headers)))
            .status,
        ).toBe(200);

        const res = await cancel(owner.headers, { reason: "Found it cheaper" });
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "order_not_cancellable", reason: "paid_online" });
        const after = await saved();
        expect(after.status).toBe("pending");
        expect(await reserved()).toBe(2);
        expect(after.metadata?.customer_cancel).toMatchObject({
          by: "customer",
          reason: "Found it cheaper",
          outcome: "requested",
        });
        expect(await audits("order.customer_cancel_request", order.id)).toHaveLength(1);
        // Asking again records nothing new.
        expect((await cancel(owner.headers)).status).toBe(409);
        expect(await audits("order.customer_cancel_request", order.id)).toHaveLength(1);
      });

      it("a partial capture counts as paid online too (security review M1)", async () => {
        const container = getContainer();
        const { order, owner, cancel, saved, reserved } = await setup();
        const manager = await staffUser(container, "manager");
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["payment_collections.payments.id"],
          filters: { id: order.id },
        });
        const paymentId = (
          data[0] as unknown as { payment_collections: { payments: { id: string }[] }[] }
        ).payment_collections[0]!.payments[0]!.id;
        const part = await api.post(
          `/admin/payments/${paymentId}/capture`,
          { amount: 100 },
          opts(manager.headers),
        );
        expect(part.status).toBe(200);
        expect(part.data.payment.captured_at).toBeFalsy();
        const tracked = await api.get(`/store/orders/${order.id}/tracking`, opts(owner.headers));
        expect(tracked.data.order.can_cancel).toBe(false);
        const res = await cancel(owner.headers);
        expect(res.status).toBe(409);
        expect(res.data.reason).toBe("paid_online");
        expect((await saved()).status).toBe("pending");
        expect(await reserved()).toBe(2);
        const refunds = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "payment",
          fields: ["refunds.id"],
          filters: { id: paymentId },
        });
        expect((refunds.data[0] as { refunds?: unknown[] }).refunds ?? []).toHaveLength(0);

        // A capture that lands after the route's check (L1): the workflow's own last check
        // refuses before Medusa's cancel, and the cancel record is undone.
        const late = await customerCancelOrderWorkflow(container)
          .run({
            input: { order_id: order.id, by: "customer", reason: null, outcome: "cancelled" },
          })
          .then(
            () => null,
            (err: unknown) => err,
          );
        expect(blockFromError(late)).toBe("paid_online");
        // The record is put back as it was: the request from the route call above.
        expect((await saved()).metadata?.customer_cancel).toMatchObject({ outcome: "requested" });
        expect((await saved()).status).toBe("pending");
      });

      it("an order id from the lookup opens nothing else: transfer and returns are 404 (H1)", async () => {
        const { order, pk, owner, lookup } = await setup();
        const found = await lookup();
        const id = found.data.order.cancel.order_id as string;
        expect(id).toBe(order.id);
        const other = await customerHeaders(pk);
        const store = { "x-publishable-api-key": pk };

        const transfer = await api.post(
          `/store/orders/${id}/transfer/request`,
          {},
          opts(other.headers),
        );
        expect(transfer.status).toBe(404);
        expect(JSON.stringify(transfer.data)).not.toContain("Road 1");
        for (const path of ["cancel", "accept", "decline"]) {
          expect(
            (
              await api.post(
                `/store/orders/${id}/transfer/${path}`,
                { token: "x" },
                opts(other.headers),
              )
            ).status,
          ).toBe(404);
        }
        const returns = await api.post(
          "/store/returns",
          { order_id: id, items: [], return_shipping: { option_id: "so_x" } },
          opts(store),
        );
        expect(returns.status).toBe(404);
        // No transfer was left on the order.
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "order_change",
            fields: ["id", "change_type"],
            filters: { order_id: id },
          });
        expect(
          data.filter((c) => (c as { change_type?: string }).change_type === "transfer"),
        ).toEqual([]);

        // Reads under the order (each route checks the customer): the owner still sees it;
        // another customer and a guest with only the id do not.
        expect((await api.get(`/store/orders/${id}`, opts(owner.headers))).status).toBe(200);
        expect((await api.get(`/store/orders/${id}/tracking`, opts(owner.headers))).status).toBe(
          200,
        );
        expect((await api.get(`/store/orders/${id}/tracking`, opts(other.headers))).status).toBe(
          404,
        );
        expect((await api.get(`/store/orders/${id}/invoice.pdf`, opts(other.headers))).status).toBe(
          404,
        );
        expect((await api.get(`/store/orders/${id}`, opts(store))).status).toBe(404);
      });

      it("pack and cancel at the same moment: exactly one wins, and the state matches it", async () => {
        const container = getContainer();
        for (let round = 0; round < 3; round++) {
          resetRateLimits();
          const { owner, cancel, pack, saved, reserved } = await setup();
          const warehouse = await staffUser(container, "warehouse_stock");
          const [c, p] = await Promise.all([cancel(owner.headers), pack(warehouse.headers)]);
          const after = await saved();
          const packedAt = (after.metadata?.tracking as { packed_at?: string } | undefined)
            ?.packed_at;
          if (c.status === 200) {
            expect(p.status).toBe(400);
            expect(after.status).toBe("canceled");
            expect(packedAt).toBeUndefined();
            expect(await reserved()).toBe(0);
          } else {
            expect(c.status).toBe(409);
            expect(c.data.reason).toBe("packed");
            expect(p.status).toBe(200);
            expect(after.status).toBe("pending");
            expect(packedAt).toEqual(expect.any(String));
            expect(after.metadata).not.toHaveProperty("customer_cancel");
            expect(await reserved()).toBe(2);
          }
        }
      });
    });
  },
});
