import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import pruneJob from "../../src/jobs/webhook-events-prune";
import { syncCourierStatuses } from "../../src/lib/courier-api/booking";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { prepareValues } from "../../src/modules/integrations/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// The shared courier code (#438, #856): status callback, cancel, bulk booking, lookups and
// "Test connection", against a made-up courier that has every optional call. No courier is
// contacted; each real courier has its own tests against a fake of its documented API.

async function configure(container: MedusaContainer, values: Record<string, string>) {
  const { settings, secrets, errors } = prepareValues(
    FAKE_COURIER,
    CONNECTORS[FAKE_COURIER]!,
    values,
  );
  expect(errors).toEqual([]);
  await updateConnectorWorkflow(container).run({
    input: { slug: FAKE_COURIER, actor: { user_id: null, role: null }, settings, secrets },
  });
}

type FulfilmentView = {
  id: string;
  shipped_at: string | null;
  delivered_at: string | null;
  metadata: Record<string, unknown> | null;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("courier connector: callback, cancel, bulk, lookups, test connection", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let courier: ReturnType<typeof installFakeCourier>;

      beforeEach(async () => {
        await seedRoles(getContainer());
        courier = installFakeCourier();
      });
      afterEach(() => courier.remove());

      /** A Cash on Delivery order with one packed fulfilment, and the staff who handle it. */
      async function packedOrder() {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data } = await query.graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: order.id },
        });
        const lines = (
          data[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const manager = await staffUser(container, "order_manager");
        const packed = await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items: lines },
          opts(manager.headers),
        );
        expect(packed.status).toBe(200);
        const fulfilment = async () => {
          const { data: rows } = await query.graph({
            entity: "order",
            fields: [
              "fulfillments.id",
              "fulfillments.shipped_at",
              "fulfillments.delivered_at",
              "fulfillments.metadata",
            ],
            filters: { id: order.id },
          });
          return (rows[0] as unknown as { fulfillments: FulfilmentView[] }).fulfillments[0]!;
        };
        const id = (await fulfilment()).id;
        const base = `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`;
        const booking = async () =>
          (await fulfilment()).metadata?.courier_booking as
            { consignment_id: string; status: string } | undefined;
        return { container, order, manager, fulfilment, booking, id, base };
      }

      const events = (container: MedusaContainer) =>
        container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).listWebhookEvents({});

      /** Waits for the work a callback does after its answer. */
      async function handled(container: MedusaContainer, count: number) {
        for (let i = 0; i < 100; i++) {
          const rows = await events(container);
          if (rows.length === count && rows.every((r) => r.outcome)) return rows;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error("the callback was not handled in time");
      }

      it("switched off: no callback route, no cancel, no bulk booking, nothing asked", async () => {
        const o = await packedOrder();
        const hook = () =>
          api.post(
            `/hooks/couriers/${FAKE_COURIER}`,
            { consignment: "TC1-1", reference: "1" },
            opts({ "x-test-secret": FAKE_VALUES.webhook_secret }),
          );
        // No keys at all, then every key but mode "off", then on without a callback secret.
        expect((await hook()).status).toBe(404);
        await configure(o.container, { ...FAKE_VALUES, mode: "off" });
        expect((await hook()).status).toBe(404);
        expect((await api.post("/hooks/couriers/nobody", {}, opts({}))).status).toBe(404);

        const list = await api.get("/admin/couriers", opts(o.manager.headers));
        expect(list.data.couriers.every((c: { api: boolean }) => c.api === false)).toBe(true);
        expect(
          (await api.post(`${o.base}/cancel`, { reason: "test" }, opts(o.manager.headers))).status,
        ).toBe(400);
        const bulk = await api.post(
          "/admin/courier-bookings",
          { courier: FAKE_COURIER, parcels: [{ order_id: o.order.id, fulfillment_id: o.id }] },
          opts(o.manager.headers),
        );
        expect(bulk.status).toBe(200);
        expect(bulk.data.results).toEqual([
          { fulfillment_id: o.id, ok: false, message: expect.stringMatching(/not set up/) },
        ]);
        const owner = await staffUser(o.container, "owner");
        expect(
          (await api.post(`/admin/integrations/${FAKE_COURIER}/test`, {}, opts(owner.headers)))
            .status,
        ).toBe(400);
        expect(
          (await api.get(`/admin/couriers/${FAKE_COURIER}/quote`, opts(o.manager.headers))).status,
        ).toBe(400);
        expect(courier.calls).toEqual([]);
        expect(await events(o.container)).toEqual([]);
        expect((await o.fulfilment()).shipped_at).toBeNull();
      });

      it("callback: the secret is the way in, the same one counts once, the status comes from the API", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        expect(
          (await api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers))).status,
        ).toBe(200);
        const consignment = (await o.booking())!.consignment_id;
        const reference = String(o.order.display_id);
        // The callback claims "delivered"; the courier's API says the parcel is on its way.
        // It also carries the customer's details, which must never be stored.
        const body = {
          consignment,
          reference,
          status: "delivered",
          time: "2026-12-24T10:00:00Z",
          customer_name: "Test Shopper",
          customer_phone: "01700000000",
          address: { line: "House 1, Road 1" },
        };
        const hook = (payload: object, secret?: string) =>
          api.post(
            `/hooks/couriers/${FAKE_COURIER}`,
            payload,
            opts(secret ? { "x-test-secret": secret } : {}),
          );

        expect((await hook(body)).status).toBe(401);
        expect((await hook(body, "test-wrong-value")).status).toBe(401);
        expect(await events(o.container)).toEqual([]);

        courier.state.status = "in_transit";
        courier.calls.length = 0;
        const accepted = await hook(body, FAKE_VALUES.webhook_secret);
        expect(accepted.status).toBe(202);
        expect(accepted.headers["x-test-ack"]).toBe("yes");
        const [stored] = await handled(o.container, 1);
        expect(stored).toMatchObject({
          source: `courier:${FAKE_COURIER}`,
          reference,
          // Only the fields the courier's code allows: ids and the status.
          payload: { consignment, reference, status: "delivered" },
          outcome: "updated",
          deliveries: 1,
        });
        expect(await o.booking()).toMatchObject({ status: "in_transit" });
        expect((await o.fulfilment()).delivered_at).toBeNull();
        expect(courier.calls).toEqual([`track ${consignment}`]);

        // The same callback again (a replay, or the courier's retry): answered, not acted on.
        expect((await hook(body, FAKE_VALUES.webhook_secret)).status).toBe(202);
        expect((await hook({ ...body }, FAKE_VALUES.webhook_secret)).status).toBe(202);
        expect(await handled(o.container, 1)).toMatchObject([{ deliveries: 3 }]);
        expect(courier.calls).toEqual([`track ${consignment}`]);

        // A callback that is not about a parcel is answered and not stored.
        expect((await hook({ event: "hello" }, FAKE_VALUES.webhook_secret)).status).toBe(202);
        // A parcel the store did not book with this courier under that reference: stored, unused.
        const stranger = { consignment: "TC999-1", reference, status: "delivered" };
        expect((await hook(stranger, FAKE_VALUES.webhook_secret)).status).toBe(202);
        const other = { consignment, reference: "999999", status: "delivered" };
        expect((await hook(other, FAKE_VALUES.webhook_secret)).status).toBe(202);
        const rows = await handled(o.container, 3);
        expect(rows.map((r) => r.outcome).sort()).toEqual(["unmatched", "unmatched", "updated"]);
        expect(courier.calls).toEqual([`track ${consignment}`]);

        // A later, different callback: delivered now, marked delivered once, audited once.
        courier.state.status = "delivered";
        const later = { ...body, time: "2026-12-25T10:00:00Z" };
        expect((await hook(later, FAKE_VALUES.webhook_secret)).status).toBe(202);
        await handled(o.container, 4);
        expect((await o.fulfilment()).delivered_at).toBeTruthy();
        expect(await o.booking()).toMatchObject({ status: "delivered" });
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(
          await audit.listAuditEntries({ action: "courier.delivered", entity_id: o.id }),
        ).toHaveLength(1);
        // Delivered is final: neither a callback nor the status job asks again.
        const before = courier.calls.length;
        expect(
          (await hook({ ...body, time: "2026-12-26T10:00:00Z" }, FAKE_VALUES.webhook_secret))
            .status,
        ).toBe(202);
        const all = await handled(o.container, 5);
        expect(all.filter((r) => r.outcome === "unchanged")).toHaveLength(1);
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toHaveLength(before);
        // Nothing of the secret is stored with the callbacks or the audit log.
        const kept = JSON.stringify([all, await audit.listAuditEntries({})]);
        expect(kept).not.toContain(FAKE_VALUES.webhook_secret);
        expect(kept).not.toContain(FAKE_VALUES.api_key);
        // Nor the customer's name, phone or address.
        expect(JSON.stringify(all)).not.toMatch(/Test Shopper|01700000000|House 1/);
      });

      it("inbound events: stored once whoever asks, other database errors are thrown, old ones pruned", async () => {
        const service = getContainer().resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const event = {
          source: "courier:x",
          eventHash: "h1",
          reference: "1042",
          payload: { status: "delivered" },
        };
        // Two at once: the unique index lets one in.
        const both = await Promise.all([
          service.storeInboundEvent(event),
          service.storeInboundEvent(event),
        ]);
        expect(both.map((r) => r.created).sort()).toEqual([false, true]);
        expect(both[0]!.id).toBe(both[1]!.id);
        expect(await service.storeInboundEvent(event)).toEqual({ id: both[0]!.id, created: false });
        // A repeat only counts: what was stored first stays, whatever the repeat carries.
        const first = (await service.listWebhookEvents({ id: both[0]!.id }))[0]!;
        await new Promise((r) => setTimeout(r, 20));
        await service.storeInboundEvent({ ...event, reference: "9", payload: { status: "x" } });
        const again = (await service.listWebhookEvents({ id: both[0]!.id }))[0]!;
        expect(again).toMatchObject({ reference: "1042", payload: { status: "delivered" } });
        expect(again.deliveries).toBe(first.deliveries + 1);
        expect(again.updated_at.getTime()).toBeGreaterThan(first.updated_at.getTime());
        expect(again.created_at).toEqual(first.created_at);
        // The same hash from another source is another event.
        const payment = await service.storeInboundEvent({ ...event, source: "payment:x" });
        expect(payment.created).toBe(true);
        expect(
          (await service.listWebhookEvents({}, { order: { source: "ASC" } })).map((r) => [
            r.source,
            r.reference,
            r.deliveries,
            r.outcome,
          ]),
        ).toEqual([
          ["courier:x", "1042", 4, null],
          ["payment:x", "1042", 1, null],
        ]);
        // A database error that is not "already stored" is not swallowed as a replay.
        await expect(
          service.storeInboundEvent({ ...event, source: null as unknown as string }),
        ).rejects.toThrow();
        // The outcome is one of the listed values or empty.
        await expect(
          service.updateWebhookEvents({ id: payment.id, outcome: "made_up" }),
        ).rejects.toThrow();
        await service.updateWebhookEvents({ id: payment.id, outcome: "failed" });

        // Pruning goes by the last time a row was touched.
        expect(await service.pruneInboundEvents(new Date(Date.now() - 60_000))).toBe(0);
        expect(await service.pruneInboundEvents(new Date(Date.now() + 60_000))).toBe(2);
        expect(await service.listWebhookEvents({})).toEqual([]);
        // The daily job deletes nothing that is younger than 90 days.
        await service.storeInboundEvent(event);
        await pruneJob(getContainer());
        expect(await service.listWebhookEvents({})).toHaveLength(1);
      });

      it("cancel waits for a status check under way: a late answer never undoes the cancel", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        expect(
          (await api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers))).status,
        ).toBe(200);
        // The courier says "in transit", slowly: the status check holds the parcel meanwhile.
        courier.state.status = "in_transit";
        let release!: () => void;
        courier.state.hold = new Promise<void>((r) => (release = r));
        const check = syncCourierStatuses(o.container);
        while (!courier.calls.some((c) => c.startsWith("track "))) {
          await new Promise((r) => setTimeout(r, 20));
        }
        // Staff cancel while that answer is still on its way.
        const cancel = api.post(
          `${o.base}/cancel`,
          { reason: "Customer changed mind" },
          opts(o.manager.headers),
        );
        await new Promise((r) => setTimeout(r, 300));
        expect(courier.calls.some((c) => c.startsWith("cancel "))).toBe(false); // waiting
        release();
        expect(await check).toBe(1);
        expect((await cancel).status).toBe(200);
        courier.state.hold = null;
        expect(await o.booking()).toMatchObject({ status: "cancelled" });
        expect(await syncCourierStatuses(o.container)).toBe(0);
      });

      it("staff limited to a location: cancel and bulk booking only for parcels of that location", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const [parcel] = await o.container
          .resolve(Modules.FULFILLMENT)
          .listFulfillments({ id: [o.id] }, { select: ["id", "location_id"] });
        const own = parcel!.location_id!;
        const other = (
          await o.container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Second warehouse" })
        ).id;
        const rbac = o.container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const staffAt = async (location: string) => {
          const key = `custom_fulfil_${location === own ? "own" : "other"}`;
          const role = await rbac.createRoles({
            key,
            name: { en: key, bn: key },
            description: { en: "", bn: "" },
            base_role_key: "support_readonly",
          });
          for (const permission_key of ["orders.view", "orders.fulfil"]) {
            await rbac.createRolePermissions({ role_id: role.id, permission_key });
          }
          const staff = await staffUser(o.container, key);
          await rbac.setUserRole(staff.user.id, key, location);
          return staff;
        };
        const elsewhere = await staffAt(other);
        const here = await staffAt(own);
        const parcels = [{ order_id: o.order.id, fulfillment_id: o.id }];
        const bulk = (headers: object, list: object[] = parcels) =>
          api.post(
            "/admin/courier-bookings",
            { courier: FAKE_COURIER, parcels: list },
            opts(headers),
          );
        const cancel = (headers: object) =>
          api.post(`${o.base}/cancel`, { reason: "Customer changed mind" }, opts(headers));

        // Another location's staff: refused before anything is asked of the courier.
        expect((await bulk(elsewhere.headers)).status).toBe(403);
        // A parcel that does not exist has no known location: refused too (fails closed).
        expect(
          (
            await bulk(here.headers, [
              ...parcels,
              { order_id: o.order.id, fulfillment_id: "ful_x" },
            ])
          ).status,
        ).toBe(403);
        expect(courier.calls).toEqual([]);
        const booked = await bulk(here.headers);
        expect(booked.status).toBe(200);
        expect(booked.data.results).toMatchObject([{ fulfillment_id: o.id, ok: true }]);

        expect((await cancel(elsewhere.headers)).status).toBe(403);
        expect(courier.calls.some((c) => c.startsWith("cancel "))).toBe(false);
        expect(await o.booking()).not.toMatchObject({ status: "cancelled" });
        expect((await cancel(here.headers)).status).toBe(200);
        expect(await o.booking()).toMatchObject({ status: "cancelled" });
      });

      it("cancel: staff who may fulfil, the courier's refusal is shown, a cancelled parcel is final", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const cancel = (headers: object, body: object = { reason: "Customer changed mind" }) =>
          api.post(`${o.base}/cancel`, body, opts(headers));

        // Not booked from here yet.
        expect((await cancel(o.manager.headers)).status).toBe(400);
        expect(
          (await api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers))).status,
        ).toBe(200);
        const consignment = (await o.booking())!.consignment_id;
        const list = await api.get("/admin/couriers", opts(o.manager.headers));
        expect(
          list.data.couriers.find((c: { code: string }) => c.code === FAKE_COURIER) ?? null,
        ).toBeNull(); // not one of the shop's couriers: only the fixed list is shown

        const sales = await staffUser(o.container, "sales_showroom");
        expect((await cancel(sales.headers)).status).toBe(403);
        expect((await cancel(o.manager.headers, {})).status).toBe(400);
        courier.calls.length = 0;

        courier.state.refuse.cancel = "The parcel is already with the rider.";
        const refused = await cancel(o.manager.headers);
        expect(refused.status).toBe(422);
        expect(refused.data.message).toBe("The parcel is already with the rider.");
        expect(await o.booking()).toMatchObject({ status: "packed" });

        courier.state.refuse = {};
        const done = await cancel(o.manager.headers);
        expect(done.status).toBe(200);
        expect(done.data.booking).toMatchObject({ status: "cancelled" });
        expect(courier.calls.at(-1)).toBe(`cancel ${consignment} Customer changed mind`);
        expect(await o.booking()).toMatchObject({ status: "cancelled" });

        // Final: a second cancel is refused before the courier is asked, and the job stops asking.
        const before = courier.calls.length;
        expect((await cancel(o.manager.headers)).status).toBe(400);
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toHaveLength(before);

        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ action: "courier.cancel" });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          entity_id: o.id,
          actor_user_id: o.manager.user.id,
          before: { status: "packed" },
          after: { order_id: o.order.id, courier: FAKE_COURIER, consignment_id: consignment },
        });
        expect(JSON.stringify(entries)).not.toContain("Customer changed mind");
      });

      it("bulk booking: one result per parcel, a refusal stops nothing, a second run books nothing twice", async () => {
        const a = await packedOrder();
        const b = await packedOrder();
        await configure(a.container, FAKE_VALUES);
        const parcels = [
          { order_id: a.order.id, fulfillment_id: a.id },
          { order_id: b.order.id, fulfillment_id: "ful_missing" },
          { order_id: b.order.id, fulfillment_id: b.id },
        ];
        const bulk = (headers: object, body: object = { courier: FAKE_COURIER, parcels }) =>
          api.post("/admin/courier-bookings", body, opts(headers));

        const sales = await staffUser(a.container, "sales_showroom");
        expect((await bulk(sales.headers)).status).toBe(403);
        expect((await bulk(a.manager.headers, { courier: FAKE_COURIER, parcels: [] })).status).toBe(
          400,
        );
        expect(
          (
            await bulk(a.manager.headers, {
              courier: FAKE_COURIER,
              parcels: [parcels[0], parcels[0]],
            })
          ).status,
        ).toBe(400);
        expect(courier.calls).toEqual([]);

        const first = await bulk(a.manager.headers);
        expect(first.status).toBe(200);
        expect(first.data.results).toEqual([
          {
            fulfillment_id: a.id,
            ok: true,
            booking: expect.objectContaining({ status: "packed" }),
          },
          { fulfillment_id: "ful_missing", ok: false, message: "Fulfilment not found" },
          {
            fulfillment_id: b.id,
            ok: true,
            booking: expect.objectContaining({ status: "packed" }),
          },
        ]);
        expect((await a.fulfilment()).shipped_at).toBeTruthy();
        expect((await b.fulfilment()).shipped_at).toBeTruthy();
        expect(courier.calls.filter((c) => c.startsWith("book "))).toHaveLength(2);

        // The same request again: every parcel is already shipped, the courier is not asked.
        const again = await bulk(a.manager.headers);
        expect(again.data.results.map((r: { ok: boolean }) => r.ok)).toEqual([false, false, false]);
        expect(courier.calls.filter((c) => c.startsWith("book "))).toHaveLength(2);
        const audit = a.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "courier.book" })).toHaveLength(2);
      });

      it("lookups and Test connection: asked from the courier, the result saved without keys", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const quote = await api.get(
          `/admin/couriers/${FAKE_COURIER}/quote?weight=500&area=1`,
          opts(o.manager.headers),
        );
        expect(quote.status).toBe(200);
        expect(quote.data.quote).toEqual({ delivery_fee: 60, cod_fee: 10 });
        const areas = await api.get(
          `/admin/couriers/${FAKE_COURIER}/areas?post_code=1209`,
          opts(o.manager.headers),
        );
        expect(areas.data.areas).toEqual([{ id: "1", name: "Dhanmondi" }]);
        expect(courier.calls).toEqual([
          'quote {"weight":"500","area":"1"}',
          'areas {"post_code":"1209"}',
        ]);
        expect((await api.get(`/admin/couriers/${FAKE_COURIER}/areas`, opts({}))).status).toBe(401);

        // Only staff who may edit keys may test them.
        const test = (headers: object) =>
          api.post(`/admin/integrations/${FAKE_COURIER}/test`, {}, opts(headers));
        expect((await test(o.manager.headers)).status).toBe(403);
        const owner = await staffUser(o.container, "owner");
        const ok = await test(owner.headers);
        expect(ok.status).toBe(200);
        expect(ok.data.integration).toMatchObject({
          last_test_ok: true,
          last_test_message: null,
          last_test_at: expect.any(String),
        });
        courier.state.refuse.check = "Test courier did not accept the saved keys.";
        const failed = await test(owner.headers);
        expect(failed.status).toBe(200);
        expect(failed.data.integration).toMatchObject({
          last_test_ok: false,
          last_test_message: "Test courier did not accept the saved keys.",
        });
        expect(JSON.stringify(failed.data)).not.toContain(FAKE_VALUES.api_key);
        expect(JSON.stringify(failed.data)).not.toContain(FAKE_VALUES.webhook_secret);
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ action: "integration.test" });
        expect(entries.map((e) => e.after)).toEqual([{ ok: true }, { ok: false }]);
        // Saving a key again makes the last result stale.
        await configure(o.container, { api_key: "test-courier-value-0003" });
        const view = await api.get(`/admin/integrations/${FAKE_COURIER}`, opts(owner.headers));
        expect(view.data.integration.last_test_ok).toBeNull();
        // The result is written in the connector's turn, like a save: 409 while it stays busy.
        const locking = o.container.resolve(Modules.LOCKING);
        const lockKey = `integration:${FAKE_COURIER}`;
        await locking.acquire(lockKey, { ownerId: "test" });
        const busy = await test(owner.headers);
        await locking.release(lockKey, { ownerId: "test" });
        expect(busy.status).toBe(409);
        const after = await api.get(`/admin/integrations/${FAKE_COURIER}`, opts(owner.headers));
        expect(after.data.integration.last_test_ok).toBeNull();
      });

      it("keys saved while a test runs are not marked with its result", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        await configure(container, FAKE_VALUES);
        let release!: () => void;
        courier.state.hold = new Promise<void>((r) => (release = r));
        const path = `/admin/integrations/${FAKE_COURIER}`;
        const running = api.post(`${path}/test`, {}, opts(owner.headers));
        while (!courier.calls.includes("check")) await new Promise((r) => setTimeout(r, 20));
        // The courier has not answered yet, and a save does not wait for it.
        const values = { api_key: "test-courier-value-0004" };
        const saved = await api.post(path, { values }, opts(owner.headers));
        expect(saved.status).toBe(200);
        release();
        const res = await running;
        expect(res.status).toBe(409);
        expect(res.data.message).toMatch(/changed while the test ran/);
        const view = await api.get(path, opts(owner.headers));
        expect(view.data.integration).toMatchObject({ last_test_ok: null, last_test_at: null });

        courier.state.hold = null;
        const again = await api.post(`${path}/test`, {}, opts(owner.headers));
        expect(again.data.integration.last_test_ok).toBe(true);
      });
    });
  },
});
