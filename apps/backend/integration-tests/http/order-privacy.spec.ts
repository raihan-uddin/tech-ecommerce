import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();

/** A customer and bearer headers for the Store API. */
async function customerHeaders(container: MedusaContainer, publishableKey: string) {
  const customer = await container
    .resolve(Modules.CUSTOMER)
    .createCustomers({ email: `buyer${Date.now()}@example.test` });
  const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig
    .http as { jwtSecret: string };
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
    headers: { authorization: `Bearer ${token}`, "x-publishable-api-key": publishableKey },
  };
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("order privacy, COD calls and courier name (#343, #624)", () => {
      let seeded: SeedStoreResult;
      const call = (method: "get" | "post", path: string, headers: object, body?: object) =>
        method === "get"
          ? api.get(path, { headers, validateStatus: () => true })
          : api.post(path, body ?? {}, { headers, validateStatus: () => true });

      beforeEach(async () => {
        seeded = await seedStore(getContainer(), client!);
        await seedRoles(getContainer());
      });

      async function order(customer_id?: string) {
        return getContainer()
          .resolve(Modules.ORDER)
          .createOrders({
            currency_code: "bdt",
            email: "buyer@example.test",
            customer_id,
            region_id: seeded.regionId,
            items: [{ title: "Camera", quantity: 1, unit_price: 5000 }],
            metadata: { pickup_ready: { at: "2026-12-09T10:00:00Z", by: "staff@x.test" } },
          });
      }

      it("POST /admin/orders/:id/cod-call appends server-side, with staff and time; audited", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const o = await order();
        const path = `/admin/orders/${o.id}/cod-call`;
        const first = await call("post", path, sales.headers, {
          outcome: "no_answer",
          note: " rang twice ",
        });
        expect(first.status).toBe(200);
        const second = await call("post", path, sales.headers, { outcome: "confirmed" });
        expect(second.status).toBe(200);

        const saved = await getContainer()
          .resolve(Modules.ORDER)
          .retrieveOrder(o.id, { select: ["metadata"] });
        const calls = saved.metadata!.cod_call as Record<string, unknown>[];
        expect(calls).toHaveLength(2);
        expect(calls[0]).toEqual({
          note: "rang twice",
          outcome: "no_answer",
          staff_id: sales.user.id,
          staff_email: sales.user.email,
          at: expect.any(String),
        });
        expect(calls[1]).toMatchObject({ outcome: "confirmed", note: "" });
        // Other metadata keys are kept.
        expect(saved.metadata!.pickup_ready).toBeTruthy();

        // A pickup-ready save through the core order route (the admin widget sends only
        // `pickup_ready`) must keep the COD calls: Medusa merges metadata keys.
        const pickup = await call("post", `/admin/orders/${o.id}`, sales.headers, {
          metadata: { pickup_ready: { at: "2026-12-10T09:00:00Z", by: sales.user.id } },
        });
        expect(pickup.status).toBe(200);
        const merged = await getContainer()
          .resolve(Modules.ORDER)
          .retrieveOrder(o.id, { select: ["metadata"] });
        expect(merged.metadata!.cod_call).toEqual(calls);
        expect(merged.metadata!.pickup_ready).toEqual({
          at: "2026-12-10T09:00:00Z",
          by: sales.user.id,
        });

        const entries = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "order.cod_call", entity_id: o.id });
        expect(entries).toHaveLength(2);
        // What happened and when; the note's text stays on the order only.
        for (const e of entries) {
          expect(e.after).toEqual({ outcome: expect.any(String), at: expect.any(String) });
        }
        expect(entries[0]!.actor_user_id).toBe(sales.user.id);
      });

      it("cod-call: denied without orders.edit, 400 on bad input, 404 on an unknown order", async () => {
        const o = await order();
        const path = `/admin/orders/${o.id}/cod-call`;
        const warehouse = await staffUser(getContainer(), "warehouse_stock");
        const denied = await call("post", path, warehouse.headers, { outcome: "confirmed" });
        expect(denied.status).toBe(403);
        expect(denied.data.required).toEqual(["orders.edit"]);

        const sales = await staffUser(getContainer(), "sales_showroom");
        for (const body of [
          {},
          { outcome: "maybe" },
          { outcome: "confirmed", note: "x".repeat(501) },
          { outcome: "confirmed", staff_id: "spoofed" },
        ]) {
          expect([body, (await call("post", path, sales.headers, body)).status]).toEqual([
            body,
            400,
          ]);
        }
        const missing = await call("post", "/admin/orders/order_missing/cod-call", sales.headers, {
          outcome: "confirmed",
        });
        expect(missing.status).toBe(404);
      });

      it("POST /admin/orders/:id/notes appends notes with author and time; audited (#755)", async () => {
        const sales = await staffUser(getContainer(), "sales_showroom");
        const o = await order();
        const path = `/admin/orders/${o.id}/notes`;
        const first = await call("post", path, sales.headers, { text: "  VIP customer  " });
        expect(first.status).toBe(200);
        const second = await call("post", path, sales.headers, {
          text: "Wants delivery after 5pm",
        });
        expect(second.status).toBe(200);
        expect(second.data.staff_notes).toHaveLength(2);

        const saved = await getContainer()
          .resolve(Modules.ORDER)
          .retrieveOrder(o.id, { select: ["metadata"] });
        const notes = saved.metadata!.staff_notes as Record<string, unknown>[];
        expect(notes).toEqual([
          {
            text: "VIP customer",
            staff_id: sales.user.id,
            staff_name: sales.user.email, // no first or last name: the email
            at: expect.any(String),
          },
          expect.objectContaining({ text: "Wants delivery after 5pm" }),
        ]);
        expect(saved.metadata!.pickup_ready).toBeTruthy();

        // The admin order page reads them from the order's metadata.
        const admin = await call("get", `/admin/orders/${o.id}?fields=id,metadata`, sales.headers);
        expect(admin.status).toBe(200);
        expect(admin.data.order.metadata.staff_notes).toEqual(notes);

        // Append only: the core order route can neither replace nor forge notes (the key is
        // dropped from its body, issue 1563).
        const forged = await call("post", `/admin/orders/${o.id}`, sales.headers, {
          metadata: { staff_notes: [] },
        });
        expect(forged.status).toBe(200);
        const after = await getContainer()
          .resolve(Modules.ORDER)
          .retrieveOrder(o.id, { select: ["metadata"] });
        expect(after.metadata!.staff_notes).toEqual(notes);

        const entries = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "order.note", entity_id: o.id });
        expect(entries).toHaveLength(2);
        for (const e of entries) expect(e.after).toEqual({ at: expect.any(String) }); // no text
        expect(entries[0]!.actor_user_id).toBe(sales.user.id);
      });

      it("notes: denied without orders.edit, 400 on bad input, 404 on an unknown order", async () => {
        const o = await order();
        const path = `/admin/orders/${o.id}/notes`;
        const warehouse = await staffUser(getContainer(), "warehouse_stock");
        const denied = await call("post", path, warehouse.headers, { text: "hello" });
        expect(denied.status).toBe(403);
        expect(denied.data.required).toEqual(["orders.edit"]);

        const sales = await staffUser(getContainer(), "sales_showroom");
        for (const body of [
          {},
          { text: "   " },
          { text: "x".repeat(1001) },
          { text: "ok", staff_name: "spoofed" },
        ]) {
          expect([body, (await call("post", path, sales.headers, body)).status]).toEqual([
            body,
            400,
          ]);
        }
        const missing = await call("post", "/admin/orders/order_missing/notes", sales.headers, {
          text: "hello",
        });
        expect(missing.status).toBe(404);
      });

      it("store order routes never return cod_call or other private metadata", async () => {
        const container = getContainer();
        const { customer, headers } = await customerHeaders(container, seeded.publishableKey);
        const o = await order(customer.id);
        await container.resolve(Modules.ORDER).updateOrders(o.id, {
          metadata: {
            pickup_ready: { at: "2026-12-09T10:00:00Z", by: "staff@x.test" },
            internal_note: "fraud check",
          },
        });
        const sales = await staffUser(container, "sales_showroom");
        await call("post", `/admin/orders/${o.id}/cod-call`, sales.headers, {
          outcome: "confirmed",
          note: "customer said OK",
        });
        await call("post", `/admin/orders/${o.id}/notes`, sales.headers, {
          text: "staff only: suspected fake",
        });

        const one = await call("get", `/store/orders/${o.id}?fields=+items.metadata`, headers);
        expect(one.status).toBe(200);
        expect(one.data.order.metadata).toEqual({ pickup_ready: { at: "2026-12-09T10:00:00Z" } });
        // The list returns order metadata by default: only the public keys are left.
        const list = await call("get", "/store/orders", headers);
        expect(list.status).toBe(200);
        const listed = list.data.orders.find((x: { id: string }) => x.id === o.id);
        expect(listed.metadata).toEqual({ pickup_ready: { at: "2026-12-09T10:00:00Z" } });
        for (const body of [one.data, list.data]) {
          const text = JSON.stringify(body);
          expect(text).not.toMatch(
            /cod_call|staff_notes|suspected fake|customer said OK|fraud check|staff@x\.test/,
          );
          expect(text).not.toContain(sales.user.email);
        }
      });

      it("shipment: additional_data.courier is saved on the fulfilment (Warehouse can ship)", async () => {
        const container = getContainer();
        const { customer, headers } = await customerHeaders(container, seeded.publishableKey);
        const o = await order(customer.id);
        const orders = container.resolve(Modules.ORDER);
        const [item] = (await orders.retrieveOrder(o.id, { relations: ["items"] })).items!;
        const [option] = await container.resolve(Modules.FULFILLMENT).listShippingOptions({});
        const fulfillment = await container.resolve(Modules.FULFILLMENT).createFulfillment({
          shipping_option_id: option!.id,
          location_id: seeded.locationIds[0]!,
          provider_id: "manual_manual",
          delivery_address: {},
          items: [{ line_item_id: item!.id, title: "Camera", sku: "", barcode: "", quantity: 1 }],
          labels: [],
          order: {},
        } as never);
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.ORDER]: { order_id: o.id },
          [Modules.FULFILLMENT]: { fulfillment_id: fulfillment.id },
        });
        await orders.registerFulfillment({
          order_id: o.id,
          items: [{ id: item!.id, quantity: 1 }],
        });

        const warehouse = await staffUser(container, "warehouse_stock");
        const path = `/admin/orders/${o.id}/fulfillments/${fulfillment.id}/shipments`;
        const body = (courier: unknown) => ({
          items: [{ id: item!.id, quantity: 1 }],
          labels: [
            { tracking_number: "ST-1001", tracking_url: "https://x.test/ST-1001", label_url: "" },
          ],
          additional_data: { courier },
        });
        expect((await call("post", path, warehouse.headers, body("x".repeat(61)))).status).toBe(
          400,
        );
        const res = await call("post", path, warehouse.headers, body("  Steadfast "));
        expect(res.status).toBe(200);

        const saved = await container
          .resolve(Modules.FULFILLMENT)
          .retrieveFulfillment(fulfillment.id, { select: ["metadata", "shipped_at"] });
        expect(saved.metadata).toEqual({ courier: "Steadfast" });
        expect(saved.shipped_at).toBeTruthy();

        // The customer sees the courier's name and number with their order.
        const store = await call("get", `/store/orders/${o.id}/tracking`, headers);
        expect(store.status).toBe(200);
        expect(store.data.order.shipments).toEqual([
          expect.objectContaining({ courier: "Steadfast", tracking_number: "ST-1001" }),
        ]);

        // The whole fulfilment, as the account page reads it: never who packed or shipped it.
        const by = await container
          .resolve(Modules.FULFILLMENT)
          .retrieveFulfillment(fulfillment.id, { select: ["marked_shipped_by"] });
        expect(by.marked_shipped_by).toBe(warehouse.user.id);
        for (const path of [`/store/orders/${o.id}`, "/store/orders"]) {
          const whole = await call("get", `${path}?fields=*fulfillments`, headers);
          expect(whole.status).toBe(200);
          const text = JSON.stringify(whole.data);
          expect(text).toContain(fulfillment.id);
          expect(text).not.toMatch(/user_|created_by|marked_shipped_by/);
        }
      });
    });
  },
});
