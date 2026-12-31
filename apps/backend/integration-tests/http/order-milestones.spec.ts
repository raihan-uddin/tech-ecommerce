import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { dhakaToday } from "../../src/lib/order-tracking";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const PHONE = "01700000000";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** A Dhaka day `n` days from today. */
const day = (n: number) => {
  const [y, m, d] = dhakaToday().split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};

// Delivery milestones (issue 789, part 4): packed, out for delivery and the ETA, set by staff
// with orders.fulfil, shown to the customer without who set them.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /admin/orders/:id/tracking (issue 789)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      const opts = (headers: object) => ({ headers, validateStatus: () => true });

      /** A placed COD order (guest, phone PHONE), owned by a fresh customer for the store routes. */
      async function setup() {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: null,
        });
        const pk = placed.seeded.publishableKey;
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: `milestones${Date.now()}@example.test` });
        await container
          .resolve(Modules.ORDER)
          .updateOrders(placed.order.id, { customer_id: customer.id });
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
        const store = { authorization: `Bearer ${token}`, "x-publishable-api-key": pk };
        const order = placed.order as { id: string; display_id: number };
        return {
          order,
          pk,
          set: (headers: object, body: object, id = order.id) =>
            api.post(`/admin/orders/${id}/tracking`, body, opts(headers)),
          track: () => api.get(`/store/orders/${order.id}/tracking`, opts(store)),
          // The order list returns order metadata by default (filtered to the public keys).
          storeOrder: async () => {
            const res = await api.get("/store/orders", opts(store));
            return {
              status: res.status,
              order: res.data.orders?.find((o: { id: string }) => o.id === order.id),
            };
          },
          lookup: () =>
            api.post(
              "/store/orders/lookup",
              { display_id: order.display_id, phone: PHONE },
              opts({ "x-publishable-api-key": pk, "x-forwarded-for": "203.0.113.9" }),
            ),
          saved: async () =>
            (
              await container
                .resolve(Modules.ORDER)
                .retrieveOrder(order.id, { select: ["metadata"] })
            ).metadata as Record<string, unknown> | null,
        };
      }

      it("orders.fulfil sets packed and the ETA, and clears an older order's mark; the customer sees times, never who", async () => {
        const container = getContainer();
        const { order, set, track, storeOrder, lookup, saved } = await setup();

        // An older order (nothing set): the same status and three null milestones.
        expect((await track()).data.order).toMatchObject({
          status: "placed",
          packed_at: null,
          out_for_delivery_at: null,
          eta: null,
        });

        // Permission: Sales & Showroom has no orders.fulfil.
        const sales = await staffUser(container, "sales_showroom");
        const denied = await set(sales.headers, { packed: true });
        expect(denied.status).toBe(403);
        expect(denied.data.required).toEqual(["orders.fulfil"]);
        expect(await saved()).not.toHaveProperty("tracking");

        const warehouse = await staffUser(container, "warehouse_stock");
        const eta = day(2);
        const packed = await set(warehouse.headers, { packed: true, eta });
        expect(packed.status).toBe(200);
        expect(packed.data).toEqual({
          order_id: order.id,
          tracking: { packed_at: expect.stringMatching(ISO), out_for_delivery_at: null, eta },
        });
        const packedAt = packed.data.tracking.packed_at as string;
        const stored = (await saved())!.tracking as Record<string, unknown>;
        expect(stored).toMatchObject({ packed_at: packedAt, packed_by: warehouse.user.id, eta });

        // Packing again keeps the first time.
        const again = await set(warehouse.headers, { packed: true });
        expect(again.data.tracking.packed_at).toBe(packedAt);

        const tracked = await track();
        expect(tracked.data.order).toMatchObject({
          status: "packed",
          packed_at: packedAt,
          out_for_delivery_at: null,
          eta,
        });

        // "Out for delivery" is entered on the parcel now (issue 483); an order marked before that
        // has it here.
        const out = await set(warehouse.headers, { out_for_delivery: true });
        expect(out.status).toBe(400);
        expect(out.data.message).toContain("on the parcel itself");
        await container.resolve(Modules.ORDER).updateOrders(order.id, {
          metadata: {
            tracking: {
              ...((await saved())!.tracking as object),
              out_for_delivery_at: new Date().toISOString(),
              out_for_delivery_by: warehouse.user.id,
            },
          },
        });
        const looked = await lookup();
        expect(looked.status).toBe(200);
        expect(looked.data.order).toMatchObject({
          status: "out_for_delivery",
          packed_at: packedAt,
          out_for_delivery_at: expect.stringMatching(ISO),
          eta,
        });

        // The store order keeps when it was packed and the ETA; who set them never leaves the API,
        // and "out for delivery" is only in the tracking answer.
        const one = await storeOrder();
        expect(one.status).toBe(200);
        expect(one.order.metadata.tracking).toEqual({
          packed_at: packedAt,
          eta,
        });
        for (const body of [one.order, (await track()).data, looked.data]) {
          const text = JSON.stringify(body);
          expect(text).not.toContain(warehouse.user.id);
          expect(text).not.toMatch(/_by"/);
        }

        // Clearing: out for delivery off and no ETA.
        const cleared = await set(warehouse.headers, { out_for_delivery: false, eta: null });
        expect(cleared.data.tracking).toEqual({
          packed_at: packedAt,
          out_for_delivery_at: null,
          eta: null,
        });
        expect((await track()).data.order.status).toBe("packed");

        // Audited with the milestone fields only.
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "order.tracking", entity_id: order.id });
        expect(entries).toHaveLength(3);
        for (const e of entries) {
          expect(e.actor_user_id).toBe(warehouse.user.id);
          for (const side of [e.before, e.after]) {
            expect(Object.keys(side as object).sort()).toEqual([
              "eta",
              "out_for_delivery_at",
              "packed_at",
            ]);
          }
          expect(JSON.stringify([e.before, e.after])).not.toContain(warehouse.user.id);
        }
        const first = entries.find((e) => (e.before as { packed_at: unknown }).packed_at === null);
        expect(first?.after).toEqual({ packed_at: packedAt, out_for_delivery_at: null, eta });
      });

      it("refuses bad input, a past ETA, an unknown order; ignores core metadata writes", async () => {
        const container = getContainer();
        const { order, set, saved } = await setup();
        const warehouse = await staffUser(container, "warehouse_stock");
        for (const body of [
          {},
          { packed: "yes" },
          { eta: "2026-02-30" },
          { eta: "24/12/2026" },
          { eta: day(-1) },
          { packed: true, packed_by: "user_spoofed" },
          { packed_at: "2026-12-01T00:00:00.000Z" },
        ]) {
          expect([body, (await set(warehouse.headers, body)).status]).toEqual([body, 400]);
        }
        // Today (Dhaka) is fine.
        expect((await set(warehouse.headers, { eta: day(0) })).status).toBe(200);
        expect((await set(warehouse.headers, { packed: true }, "order_missing")).status).toBe(404);

        // The core order route cannot write the milestones.
        const manager = await staffUser(container, "order_manager");
        const forged = await api.post(
          `/admin/orders/${order.id}`,
          { metadata: { tracking: { packed_at: "2026-12-01T00:00:00.000Z", packed_by: "x" } } },
          opts(manager.headers),
        );
        // The key is dropped from the core route's body (issue 1563): nothing changes.
        expect(forged.status).toBe(200);
        expect((await saved())!.tracking).toEqual({ eta: day(0) });
      });

      it("one change at a time per order: two at once both land", async () => {
        const container = getContainer();
        const { set, saved } = await setup();
        const warehouse = await staffUser(container, "warehouse_stock");
        const [a, b] = await Promise.all([
          set(warehouse.headers, { packed: true }),
          set(warehouse.headers, { eta: day(3) }),
        ]);
        expect([a.status, b.status]).toEqual([200, 200]);
        expect((await saved())!.tracking).toMatchObject({
          packed_at: expect.stringMatching(ISO),
          eta: day(3),
        });
      });

      it("refused on a store pickup order (it has Ready for pickup)", async () => {
        const container = getContainer();
        const warehouse = await staffUser(container, "warehouse_stock");
        const { order } = await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
        });
        const res = await api.post(
          `/admin/orders/${order.id}/tracking`,
          { packed: true },
          opts(warehouse.headers),
        );
        expect([res.status, res.data.message]).toEqual([
          400,
          "This is a store pickup order: use Ready for pickup instead.",
        ]);
        const saved = await container
          .resolve(Modules.ORDER)
          .retrieveOrder(order.id, { select: ["metadata"] });
        expect(saved.metadata ?? {}).not.toHaveProperty("tracking");
      });

      it("refused on a cancelled or a delivered order", async () => {
        const container = getContainer();
        const warehouse = await staffUser(container, "warehouse_stock");
        const manager = await staffUser(container, "order_manager");

        const cancelled = await setup();
        const cancel = await api.post(
          `/admin/orders/${cancelled.order.id}/cancel`,
          {},
          opts(manager.headers),
        );
        expect(cancel.status).toBe(200);
        const refused = await cancelled.set(warehouse.headers, { packed: true });
        expect([refused.status, refused.data.message]).toEqual([400, "This order is cancelled."]);

        const delivered = await setup();
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: delivered.order.id },
        });
        const items = (
          data[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        await api.post(
          `/admin/orders/${delivered.order.id}/fulfillments`,
          { items },
          opts(manager.headers),
        );
        const { data: withF } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["fulfillments.id"],
          filters: { id: delivered.order.id },
        });
        const fulfillmentId = (withF[0] as unknown as { fulfillments: { id: string }[] })
          .fulfillments[0]!.id;
        const done = await api.post(
          `/admin/orders/${delivered.order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
          {},
          opts(manager.headers),
        );
        expect(done.status).toBe(200);
        const late = await delivered.set(warehouse.headers, { eta: day(1) });
        expect([late.status, late.data.message]).toEqual([400, "This order is already delivered."]);
        expect(await delivered.saved()).not.toHaveProperty("tracking");
      });
    });
  },
});
