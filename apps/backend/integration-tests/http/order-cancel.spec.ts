import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  ContainerRegistrationKeys,
  generateJwtToken,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { orderCancelToken } from "../../src/lib/order-access";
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
