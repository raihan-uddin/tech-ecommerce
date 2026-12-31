import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import pruneJob from "../../src/jobs/webhook-events-prune";
import {
  CANCEL_UNKNOWN,
  CANCEL_WHILE_BOOKING,
  COD_UNSURE,
  BOOKING_UNDER_WAY,
  MODE_SWITCHED,
  OTHER_MODE,
  OWN_UNCHECKED,
  PARCEL_MAYBE_THERE,
  syncCourierStatuses,
  TEST_BOOKED,
} from "../../src/lib/courier-api/booking";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { CourierError } from "../../src/lib/courier-api/provider";
import { advanceState, recordAdvance as writeAdvance } from "../../src/lib/cash-advance";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { withOrderMetadataLock } from "../../src/lib/order-metadata";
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
import { placeOrder, recordAdvance } from "../helpers/checkout";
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
  created_at: string;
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

      /** A Cash on Delivery order of two units, packed as two parcels of one unit each. */
      async function twoParcels() {
        const container = getContainer();
        const { order, seeded } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 2,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const read = async (fields: string[]) =>
          (await query.graph({ entity: "order", fields, filters: { id: order.id } }))
            .data[0] as unknown as { items: { id: string }[]; fulfillments: FulfilmentView[] };
        const { items } = await read(["items.id"]);
        const manager = await staffUser(container, "order_manager");
        for (let i = 0; i < 2; i++) {
          const packed = await api.post(
            `/admin/orders/${order.id}/fulfillments`,
            { items: [{ id: items[0]!.id, quantity: 1 }] },
            opts(manager.headers),
          );
          expect(packed.status).toBe(200);
        }
        const all = async () =>
          (
            await read([
              "fulfillments.id",
              "fulfillments.created_at",
              "fulfillments.shipped_at",
              "fulfillments.metadata",
            ])
          ).fulfillments.sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at));
        const [a, b] = (await all()).map((f) => f.id) as [string, string];
        const url = (id: string) => `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`;
        const book = (id: string, body: object = {}) =>
          api.post(url(id), { courier: FAKE_COURIER, ...body }, opts(manager.headers));
        const cancel = (id: string) =>
          api.post(`${url(id)}/cancel`, { reason: "test" }, opts(manager.headers));
        const metadata = async (id: string) => (await all()).find((f) => f.id === id)!.metadata;
        const shipOwn = (id: string, extra: object = {}) =>
          api.post(
            `/admin/orders/${order.id}/fulfillments/${id}/shipments`,
            {
              items: [{ id: items[0]!.id, quantity: 1 }],
              labels: [],
              additional_data: { courier: "own_delivery", ...extra },
            },
            opts(manager.headers),
          );
        return { container, order, seeded, manager, a, b, book, cancel, metadata, shipOwn };
      }

      it("COD: two parcels booked at the same moment collect the money once", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        courier.state.bookMs = 300;
        const bulk = api.post(
          "/admin/courier-bookings",
          { courier: FAKE_COURIER, parcels: [{ order_id: o.order.id, fulfillment_id: o.b }] },
          opts(o.manager.headers),
        );
        const [single, many] = await Promise.all([o.book(o.a), bulk]);
        expect(single.status).toBe(200);
        expect(many.data.results).toMatchObject([{ ok: true }]);
        // The first one packed collects it, whichever was booked first.
        const amounts = courier.parcels.map((p) => p.cod_amount).sort((x, y) => y - x);
        expect(amounts).toEqual([expect.any(Number), 0]);
        expect(amounts[0]).toBeGreaterThan(0);
        expect(await o.metadata(o.a)).toMatchObject({ cod_amount: amounts[0] });
        expect(await o.metadata(o.b)).toMatchObject({ cod_amount: 0 });
      });

      it("COD: refused, by hand instead, once the other parcel is cancelled or without an answer", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        // Parcel 1 gets no answer: parcel 2 cannot know whether the money is collected there.
        courier.state.fail = new CourierError("Test courier did not answer.");
        expect((await o.book(o.a)).status).toBe(422);
        const blocked = await o.book(o.b);
        expect(blocked.status).toBe(400);
        expect(blocked.data.message).toBe(COD_UNSURE);
        // Parcel 1 is booked after all, then cancelled: parcel 2 would otherwise collect nothing.
        expect((await o.book(o.a, { checked: true })).status).toBe(200);
        expect((await o.cancel(o.a)).status).toBe(200);
        expect((await o.book(o.b)).data.message).toBe(COD_UNSURE);
        expect(courier.parcels).toHaveLength(1);
      });

      it("COD: refused after a cancel without a clear answer, until the parcel moves on", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        expect((await o.book(o.a)).status).toBe(200);
        courier.state.fail = new CourierError("Did not cancel the parcel. (HTTP 502)");
        expect((await o.cancel(o.a)).data.message).toBe(CANCEL_UNKNOWN);
        expect((await o.metadata(o.a))!.courier_booking).toMatchObject({
          status: "packed",
          cancel_unclear: true,
        });
        expect((await o.book(o.b)).data.message).toBe(COD_UNSURE);
        // The parcel moves on at the courier: it was not cancelled, so it collects the money.
        courier.state.status = "in_transit";
        await syncCourierStatuses(o.container);
        expect((await o.metadata(o.a))!.courier_booking).not.toHaveProperty("cancel_unclear");
        expect((await o.book(o.b)).status).toBe(200);
        expect(courier.parcels.at(-1)!.cod_amount).toBe(0);
      });

      it("COD: nothing is collected again once the first parcel was sent by hand", async () => {
        const hand = await twoParcels();
        await configure(hand.container, FAKE_VALUES);
        const { items } = (
          await hand.container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "order",
            fields: ["items.id"],
            filters: { id: hand.order.id },
          })
        ).data[0] as unknown as { items: { id: string }[] };
        const shipped = await api.post(
          `/admin/orders/${hand.order.id}/fulfillments/${hand.a}/shipments`,
          {
            items: [{ id: items[0]!.id, quantity: 1 }],
            labels: [{ tracking_number: "PA10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          opts(hand.manager.headers),
        );
        expect(shipped.status).toBe(200);
        expect((await hand.metadata(hand.a))!.cod_amount).toBeGreaterThan(0);
        expect((await hand.book(hand.b)).status).toBe(200);
        expect(courier.parcels.map((p) => p.cod_amount)).toEqual([0]);
      });

      it("a cancelled fulfilment the courier may still hold: `checked` is needed even when paid", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        const headers = opts(o.manager.headers);
        const owner = await staffUser(o.container, "owner");
        expect((await recordAdvance(api, o.order.id, owner)).status).toBe(200);

        courier.state.fail = new CourierError("Test courier did not answer.");
        expect((await o.book(o.a)).status).toBe(422);
        const cancel = () =>
          api.post(`/admin/orders/${o.order.id}/fulfillments/${o.a}/cancel`, {}, headers);
        // The attempt may still be running, as far as the store knows.
        expect((await cancel()).data.message).toBe(CANCEL_WHILE_BOOKING);
        const marker = (await o.metadata(o.a))!.courier_booking_pending as object;
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(o.a, {
          metadata: {
            courier_booking_pending: {
              ...marker,
              at: new Date(Date.now() - 131_000).toISOString(),
            },
          },
        });
        expect((await cancel()).status).toBe(200);
        const asked = courier.calls.length;
        const refused = await o.book(o.b);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe(PARCEL_MAYBE_THERE);
        expect(courier.calls).toHaveLength(asked);
        expect((await o.book(o.b, { checked: true })).status).toBe(200);
        expect(courier.parcels.at(-1)!.cod_amount).toBe(0);
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "courier.book_again" })).toHaveLength(1);
      });

      it.each([
        ["sandbox", "live"],
        ["live", "sandbox"],
      ])("a %s booking is not asked about or cancelled in %s mode", async (made, other) => {
        const p = await packedOrder();
        const headers = opts(p.manager.headers);
        await configure(p.container, { ...FAKE_VALUES, mode: made });
        expect((await api.post(p.base, { courier: FAKE_COURIER }, headers)).status).toBe(200);
        const id = (await p.booking())!.consignment_id;
        const asked = () => courier.calls.filter((c) => !c.startsWith("book "));

        await configure(p.container, { ...FAKE_VALUES, mode: other });
        courier.state.status = "in_transit";
        await syncCourierStatuses(p.container);
        const cancel = await api.post(`${p.base}/cancel`, { reason: "test" }, headers);
        expect(cancel.status).toBe(400);
        expect(cancel.data.message).toBe(OTHER_MODE);
        expect(asked()).toEqual([]);
        expect(await p.booking()).toMatchObject({ status: "packed" });

        await configure(p.container, { ...FAKE_VALUES, mode: made });
        await syncCourierStatuses(p.container);
        expect(asked()).toEqual([`track ${id}`]);
        expect(await p.booking()).toMatchObject({ status: "in_transit" });
      });

      it("a parcel being booked is not shipped by hand too", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        courier.state.bookMs = 1500;
        const booking = o.book(o.a);
        while (!courier.calls.some((c) => c.startsWith("book "))) {
          await new Promise((r) => setTimeout(r, 10));
        }
        const byHand = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${o.a}/shipments`,
          {
            items: [],
            labels: [{ tracking_number: "PA10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "Pathao" },
          },
          opts(o.manager.headers),
        );
        expect(byHand.status).toBe(400);
        expect(byHand.data.message).toBe(BOOKING_UNDER_WAY);
        expect((await booking).status).toBe(200);
        expect(courier.parcels).toHaveLength(1);
      });

      it("a status the store does not know: logged once with ids only, the parcel keeps its status", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        expect(
          (await api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers))).status,
        ).toBe(200);
        const warn = jest.spyOn(
          o.container.resolve(ContainerRegistrationKeys.LOGGER) as { warn(m: string): void },
          "warn",
        );
        try {
          courier.state.unknown = "Held at gate\ncall 01700-000000";
          await syncCourierStatuses(o.container);
          await syncCourierStatuses(o.container);
          const lines = warn.mock.calls.map(([m]) => m).filter((m) => m.includes("unknown status"));
          expect(lines).toEqual([
            `[courier] unknown status: courier=${FAKE_COURIER} ` +
              `consignment=${(await o.booking())!.consignment_id} raw="Held at gate\\ncall *"`,
          ]);
        } finally {
          warn.mockRestore();
        }
        expect(await o.booking()).toMatchObject({
          status: "packed",
          raw_status: courier.state.unknown,
        });
      });

      it("a parcel being booked cannot be cancelled, on either cancel route", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        courier.state.bookMs = 1500;
        const booking = o.book(o.a);
        while (!courier.calls.some((c) => c.startsWith("book "))) {
          await new Promise((r) => setTimeout(r, 10));
        }
        const headers = opts(o.manager.headers);
        const cancel = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${o.a}/cancel`,
          {},
          headers,
        );
        expect(cancel.status).toBe(400);
        expect(cancel.data.message).toBe(CANCEL_WHILE_BOOKING);
        // Medusa's own route has neither the lock nor this check: closed.
        expect((await api.post(`/admin/fulfillments/${o.a}/cancel`, {}, headers)).status).toBe(404);
        expect((await booking).status).toBe(200);
        const [f] = await o.container.resolve(Modules.FULFILLMENT).listFulfillments({ id: o.a });
        expect(f).toMatchObject({ canceled_at: null, shipped_at: expect.anything() });
        // The other parcel, which nobody books, is cancelled as before.
        expect(
          (await api.post(`/admin/orders/${o.order.id}/fulfillments/${o.b}/cancel`, {}, headers))
            .status,
        ).toBe(200);
      });

      it("finishing a saved booking waits for the order's lock: shipped once, with its quantity", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const at = new Date(Date.now() - 131_000).toISOString();
        const saved = {
          courier: FAKE_COURIER,
          consignment_id: "TC-OLD-1",
          tracking_number: "TC-OLD-1",
          status: "packed",
          raw_status: null,
          booked_at: at,
          status_at: at,
        };
        await o.container
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(o.id, { metadata: { courier_booking: saved, cod_amount: 0 } });
        const quantities = async () => {
          const { data } = await o.container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "order",
            fields: ["items.id", "items.quantity", "items.detail.shipped_quantity"],
            filters: { id: o.order.id },
          });
          return (
            data[0] as unknown as {
              items: { id: string; quantity: number; detail: { shipped_quantity: number } }[];
            }
          ).items.map((i) => ({
            id: i.id,
            quantity: Number(i.quantity),
            shipped: Number(i.detail.shipped_quantity),
          }));
        };
        const items = (await quantities()).map(({ id, quantity }) => ({ id, quantity }));
        const headers = opts(o.manager.headers);
        const both = await withOrderMetadataLock(o.container, o.order.id, async () => {
          const started = [
            api.post(o.base, { courier: FAKE_COURIER }, headers),
            api.post(
              `/admin/orders/${o.order.id}/fulfillments/${o.id}/shipments`,
              {
                items,
                labels: [{ tracking_number: "TC-OLD-1", tracking_url: "", label_url: "" }],
              },
              headers,
            ),
          ];
          await new Promise((r) => setTimeout(r, 1500));
          expect((await o.fulfilment()).shipped_at).toBeNull(); // both wait
          return started;
        });
        const results = await Promise.all(both);
        expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
        expect((await o.fulfilment()).shipped_at).toBeTruthy();
        for (const line of await quantities()) expect(line.shipped).toBe(line.quantity);
        expect(courier.calls).toEqual([]);
        // The activity log says "booked" only when the booking was finished, not when refused.
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "courier.book" })).toHaveLength(
          results[0]!.status === 200 ? 1 : 0,
        );
      });

      it("an advance in the moment a parcel is booked: the courier collects the rest only", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const actor = { user_id: null, role: null };
        const { open } = (await advanceState(o.container, o.order.id))!;
        const [book] = await withOrderMetadataLock(o.container, o.order.id, async () => {
          const started = api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers));
          await new Promise((r) => setTimeout(r, 1500)); // it has read the order and waits
          expect(courier.calls).toEqual([]);
          // null = recorded.
          expect(
            await writeAdvance(o.container, o.order.id, { amount: 1000, open }, actor),
          ).toBeNull();
          return [started];
        });
        expect((await book!).status).toBe(200);
        expect((await o.fulfilment()).metadata?.cod_amount).toBe(open - 1000);
      });

      it("a saved booking that left meanwhile is not finished and not logged as booked", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const at = new Date(Date.now() - 131_000).toISOString();
        const parcels = o.container.resolve(Modules.FULFILLMENT);
        await parcels.updateFulfillment(o.id, {
          metadata: {
            courier_booking: {
              courier: FAKE_COURIER,
              consignment_id: "TC-OLD-2",
              tracking_number: "TC-OLD-2",
              status: "packed",
              raw_status: null,
              booked_at: at,
              status_at: at,
            },
          },
        });
        const [finish] = await withOrderMetadataLock(o.container, o.order.id, async () => {
          const started = api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers));
          await new Promise((r) => setTimeout(r, 1000));
          await parcels.updateFulfillment(o.id, { shipped_at: new Date() });
          return [started]; // in a list: a promise returned bare would be waited for in the lock
        });
        expect((await finish!).status).toBe(400);
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "courier.book" })).toEqual([]);
      });

      it("the courier says yes after the parcel left with our own people: staff are told and can cancel it", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const parcels = o.container.resolve(Modules.FULFILLMENT);
        courier.state.bookMs = 1500;
        const booking = api.post(o.base, { courier: FAKE_COURIER }, opts(o.manager.headers));
        await new Promise((r) => setTimeout(r, 700));
        await parcels.updateFulfillment(o.id, {
          shipped_at: new Date(),
          metadata: { courier: "own_delivery", courier_booking_pending: null },
        });
        const late = await booking;
        const number = `TC1-${o.order.display_id}`;
        expect([late.status, late.data.message]).toEqual([
          400,
          `The courier accepted booking ${number}. Cancel it there.`,
        ]);
        // It stays our own delivery for every reader, and the booking can be cancelled from here.
        expect((await o.fulfilment()).metadata).toMatchObject({ courier: "own_delivery" });
        const cancelled = await api.post(
          `${o.base}/cancel`,
          { reason: "late" },
          opts(o.manager.headers),
        );
        expect(cancelled.status).toBe(200);
        expect(courier.calls).toContain(`cancel ${number} late`);
        expect((await o.fulfilment()).metadata?.courier_booking).toMatchObject({
          status: "cancelled",
        });
      });

      it("a test booking that never finished is not shipped by hand with any number", async () => {
        const o = await twoParcels();
        await configure(o.container, { ...FAKE_VALUES, mode: "sandbox" });
        const at = new Date(Date.now() - 131_000).toISOString();
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(o.a, {
          metadata: {
            courier_booking: {
              courier: FAKE_COURIER,
              consignment_id: "TC-TEST-1",
              tracking_number: "TC-TEST-1",
              status: "packed",
              raw_status: null,
              booked_at: at,
              status_at: at,
              sandbox: true,
            },
          },
        });
        // Its number is no real parcel: the customer must never get it.
        for (const tracking_number of ["TC-TEST-1", "PA10001"]) {
          const byHand = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${o.a}/shipments`,
            { items: [], labels: [{ tracking_number, tracking_url: "", label_url: "" }] },
            opts(o.manager.headers),
          );
          expect(byHand.status).toBe(400);
          expect(byHand.data.message).toBe(TEST_BOOKED);
        }
        // The Book button finishes it without asking the courier again.
        expect((await o.book(o.a, { sandbox: true })).status).toBe(200);
        expect(courier.calls).toEqual([]);
      });

      it("the mode the button showed is the mode it books in; the page shows what a test sends", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES); // switched to live after the page was opened
        const stale = await o.book(o.a, { sandbox: true });
        expect(stale.status).toBe(400);
        expect(stale.data.message).toBe(MODE_SWITCHED);
        expect(courier.calls).toEqual([]);

        await configure(o.container, { ...FAKE_VALUES, mode: "sandbox" });
        expect((await o.book(o.a, { sandbox: true })).status).toBe(200);
        const { data } = await api.get(
          `/admin/orders/${o.order.id}/parcel-cash`,
          opts(o.manager.headers),
        );
        const shown = data.parcels.find((p: { id: string }) => p.id === o.b);
        // A real parcel cannot count on a test parcel to collect; a second test parcel can.
        expect(shown).toMatchObject({ cod_amount: null, test_cod_amount: 0 });
        expect((await o.book(o.b, { sandbox: true })).status).toBe(200);
        expect(courier.parcels.at(-1)!.cod_amount).toBe(shown.test_cod_amount);
        // Both left with a test booking: no real parcel collects the money, and the page says so.
        const cash = await api.get(
          `/admin/orders/${o.order.id}/parcel-cash`,
          opts(o.manager.headers),
        );
        expect(cash.data.uncollected).toBe(courier.parcels[0]!.cod_amount);
        expect(cash.data.uncollected).toBeGreaterThan(0);
      });

      it("a cancel waits for a booking of the same order", async () => {
        const o = await twoParcels();
        await configure(o.container, FAKE_VALUES);
        expect((await o.book(o.a)).status).toBe(200);
        courier.state.bookMs = 400;
        const booking = o.book(o.b);
        while (courier.calls.filter((c) => c.startsWith("book ")).length < 2) {
          await new Promise((r) => setTimeout(r, 10));
        }
        const cancel = o.cancel(o.a);
        await new Promise((r) => setTimeout(r, 200));
        expect(courier.calls.some((c) => c.startsWith("cancel "))).toBe(false);
        expect((await booking).status).toBe(200);
        expect((await cancel).status).toBe(200);
      });

      it("a clear no after an attempt without an answer keeps that attempt's marker", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const book = (body: object = {}) =>
          api.post(o.base, { courier: FAKE_COURIER, ...body }, opts(o.manager.headers));
        const marker = async () => (await o.fulfilment()).metadata?.courier_booking_pending ?? null;

        courier.state.refuse.book = "Not today.";
        expect((await book()).status).toBe(422);
        expect(await marker()).toBeNull(); // nothing was open before: nothing to check

        courier.state.refuse = {};
        courier.state.fail = new CourierError("Test courier did not answer.");
        expect((await book()).status).toBe(422);
        const first = await marker();
        expect(first).toMatchObject({ courier: FAKE_COURIER });

        courier.state.refuse.book = "This invoice was already sent.";
        expect((await book({ checked: true })).status).toBe(422);
        expect(await marker()).toEqual(first);
        expect((await book()).status).toBe(400); // staff must look at the portal again
      });

      it("own delivery after a booking without an answer: only when staff looked at the courier (#483)", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const headers = opts(o.manager.headers);
        const pending = {
          courier: FAKE_COURIER,
          reference: "R-1",
          at: new Date(Date.now() - 131_000).toISOString(),
        };
        await o.container
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(o.id, { metadata: { courier_booking_pending: pending } });
        const { data } = await o.container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: o.order.id },
        });
        const items = (
          data[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const ship = (extra: object = {}) =>
          api.post(
            `/admin/orders/${o.order.id}/fulfillments/${o.id}/shipments`,
            { items, labels: [], additional_data: { courier: "own_delivery", ...extra } },
            headers,
          );
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const logged = () => audit.listAuditEntries({ action: "courier.own_delivery_checked" });
        for (const extra of [{}, { checked: false }]) {
          const refused = await ship(extra);
          expect(refused.status).toBe(400);
          expect(refused.data.message).toBe(OWN_UNCHECKED);
        }
        const kept = (await o.fulfilment()).metadata!;
        expect(kept.courier_booking_pending).toEqual(pending);
        expect(await logged()).toEqual([]);

        expect((await ship({ checked: true })).status).toBe(200);
        expect((await o.fulfilment()).metadata).toMatchObject({ courier: "own_delivery" });
        expect(await logged()).toMatchObject([{ entity_id: o.id, before: pending }]);
      });

      it("own delivery after an earlier parcel that may be at the courier: the same question (#483)", async () => {
        const o = await twoParcels();
        const pending = { courier: FAKE_COURIER, reference: "R-2", at: "2026-12-01T00:00:00Z" };
        await o.container
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(o.a, { metadata: { courier_booking_pending: pending } });
        const cancelled = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${o.a}/cancel`,
          {},
          opts(o.manager.headers),
        );
        expect(cancelled.status).toBe(200);
        const refused = await o.shipOwn(o.b);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe(OWN_UNCHECKED);
        expect((await o.shipOwn(o.b, { checked: true })).status).toBe(200);
      });

      it("a cancel without a clear answer says the outcome is unknown", async () => {
        const o = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        const headers = opts(o.manager.headers);
        expect((await api.post(o.base, { courier: FAKE_COURIER }, headers)).status).toBe(200);
        courier.state.fail = new CourierError("Did not cancel the parcel. (HTTP 502)");
        const lost = await api.post(`${o.base}/cancel`, { reason: "test" }, headers);
        expect(lost.status).toBe(422);
        expect(lost.data.message).toBe(CANCEL_UNKNOWN);
        expect(await o.booking()).toMatchObject({ status: "packed" });
        expect((await api.post(`${o.base}/cancel`, { reason: "test" }, headers)).status).toBe(200);
      });

      it("sandbox mode: the customer gets no email and no tracking number", async () => {
        const o = await twoParcels();
        const emails = async () =>
          (
            await o.container
              .resolve(Modules.NOTIFICATION)
              .listNotifications({ template: "order-shipped" })
          ).length;
        const lookup = async () =>
          (
            await api.post(
              "/store/orders/lookup",
              { display_id: o.order.display_id, phone: "01700000000" },
              opts({ "x-publishable-api-key": o.seeded.publishableKey }),
            )
          ).data;
        await configure(o.container, { ...FAKE_VALUES, mode: "sandbox" });
        const booked = await o.book(o.a);
        expect(booked.status).toBe(200);
        expect(booked.data.booking).toMatchObject({ sandbox: true });
        const number = booked.data.booking.tracking_number;
        await new Promise((r) => setTimeout(r, 1000)); // subscribers run after the response
        expect(await emails()).toBe(0);
        expect((await lookup()).order.shipments).toMatchObject([{ tracking_number: null }]);
        expect(JSON.stringify(await lookup())).not.toContain(number);
        expect(await o.metadata(o.a)).toMatchObject({ courier_booking: { sandbox: true } });

        // A live parcel of another order is told as before, so the check above can fail.
        const live = await packedOrder();
        await configure(o.container, FAKE_VALUES);
        // The test parcel collects nothing at the door: the live one next to it is not guessed.
        expect((await o.book(o.b)).data.message).toBe(COD_UNSURE);
        expect(
          (await api.post(live.base, { courier: FAKE_COURIER }, opts(live.manager.headers))).status,
        ).toBe(200);
        for (let i = 0; i < 50 && !(await emails()); i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await emails()).toBe(1);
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
        // For staff who pack orders; Sales see orders but do not book parcels.
        const sales = await staffUser(o.container, "sales_showroom");
        for (const lookup of ["quote", "areas"]) {
          const path = `/admin/couriers/${FAKE_COURIER}/${lookup}`;
          expect((await api.get(path, opts(sales.headers))).status).toBe(403);
        }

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
