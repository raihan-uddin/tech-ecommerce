import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { withOrderMetadataLock } from "../../src/lib/order-metadata";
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
import { SHIPPING_MODULE } from "../../src/modules/shipping";
import type ShippingModuleService from "../../src/modules/shipping/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// What staff enter about a parcel (issue 483). Test data only; no email provider, no courier.
const MIN = 60_000;
const NOTE = "Customer asked for the evening";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("parcel events (issue 483)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const shipping = () => getContainer().resolve<ShippingModuleService>(SHIPPING_MODULE);
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });

      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      /** An order with one packed parcel (packed an hour ago), and the staff who handle it. */
      async function packed(input: { quantity?: number; pickup?: boolean } = {}) {
        const container = getContainer();
        const { order, seeded } = await placeOrder(api, container, {
          option: input.pickup ? STORE_PICKUP : DELIVERY_DHAKA,
          provider: input.pickup ? SHOWROOM_PROVIDER : COD_PROVIDER,
          email: null,
          quantity: input.quantity,
        });
        const manager = await staffUser(container, "order_manager");
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const read = async (fields: string[]) =>
          (await query.graph({ entity: "order", fields, filters: { id: order.id } }))
            .data[0] as unknown as {
            items: { id: string }[];
            fulfillments: { id: string; location_id: string }[];
            shipping_address: { phone: string };
          };
        const { phone } = (await read(["shipping_address.phone"])).shipping_address;
        const known: string[] = [];
        const pack = async () => {
          const items = (await read(["items.id"])).items.map((i) => ({ id: i.id, quantity: 1 }));
          const res = await api.post(
            `/admin/orders/${order.id}/fulfillments`,
            { items },
            opts(manager.headers),
          );
          expect(res.status).toBe(200);
          const f = (await read(["fulfillments.id", "fulfillments.location_id"])).fulfillments.find(
            (x) => !known.includes(x.id),
          )!;
          known.push(f.id);
          await container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(`update fulfillment set created_at = now() - interval '1 hour' where id = ?`, [
              f.id,
            ]);
          return { ...f, items };
        };
        const parcel = await pack();
        const path = (id = parcel.id) => `/admin/orders/${order.id}/fulfillments/${id}`;
        const send = async (p = parcel) => {
          const res = await api.post(
            `${path(p.id)}/shipments`,
            { items: p.items, labels: [], additional_data: { courier: "own_delivery" } },
            opts(manager.headers),
          );
          expect(res.status).toBe(200);
        };
        const add = (body: object, id = parcel.id, headers: object = manager.headers) =>
          api.post(`${path(id)}/events`, { key: randomUUID(), ...body }, opts(headers));
        const withdraw = (event: string, id = parcel.id, headers: object = manager.headers) =>
          api.delete(`${path(id)}/events/${event}`, opts(headers));
        const list = async () =>
          (await api.get(`/admin/orders/${order.id}/parcel-events`, opts(manager.headers))).data;
        const lookup = async () => {
          const res = await api.post(
            "/store/orders/lookup",
            { display_id: order.display_id, phone },
            opts({
              "x-publishable-api-key": seeded.publishableKey,
              "x-forwarded-for": "203.0.113.9",
            }),
          );
          expect(res.status).toBe(200);
          return res.data.order;
        };
        const setParcel = (data: object, id = parcel.id) =>
          container.resolve(Modules.FULFILLMENT).updateFulfillment(id, data);
        const deliver = async () => {
          const res = await api.post(`${path()}/mark-as-delivered`, {}, opts(manager.headers));
          expect(res.status).toBe(200);
        };
        return {
          container,
          order,
          manager,
          parcel,
          pack,
          send,
          add,
          withdraw,
          list,
          lookup,
          setParcel,
          deliver,
        };
      }

      it("the customer sees status, branch and the notes meant for them; staff see everything", async () => {
        const o = await packed();
        // Still in the shop: only notes.
        expect((await o.add({ status: "at_hub" })).data.message).toMatch(/Mark the parcel as sent/);
        expect((await o.add({ note: NOTE })).status).toBe(200);
        await o.send();
        const at = new Date(Date.now() - 30 * MIN).toISOString();
        const hub = await o.add({ status: "at_hub", branch: "  Sylhet ", happened_at: at });
        expect(hub.status).toBe(200);
        expect(hub.data.event).toMatchObject({ status: "at_hub", branch: "Sylhet", note: null });
        const out = { status: "out_for_delivery", note: "We call first", note_public: true };
        expect((await o.add(out)).status).toBe(200);

        const seen = await o.lookup();
        expect(seen.status).toBe("out_for_delivery");
        expect(seen.shipments[0].events).toEqual([
          { status: "at_hub", at, branch: "Sylhet", note: null },
          {
            status: "out_for_delivery",
            at: expect.any(String),
            branch: null,
            note: "We call first",
          },
        ]);
        expect(seen.out_for_delivery_at).toBe(seen.shipments[0].events[1].at);
        expect(JSON.stringify(seen)).not.toContain(NOTE);
        expect(JSON.stringify(seen)).not.toMatch(/shev_|user_/);

        const { parcels, statuses } = await o.list();
        expect(statuses).toEqual(["at_hub", "out_for_delivery", "failed_attempt"]);
        expect(parcels[0]).toMatchObject({
          current: { status: "out_for_delivery" },
          no_status: null,
          no_note: null,
        });
        expect(parcels[0].events).toHaveLength(3);
        expect(JSON.stringify(parcels)).toContain(NOTE);

        // Audited without the text of the notes.
        const entries = await audits("parcel.event_add");
        expect(entries).toHaveLength(3);
        expect(entries[0]).toMatchObject({
          entity_id: o.parcel.id,
          actor_user_id: o.manager.user.id,
        });
        expect(JSON.stringify(entries)).not.toMatch(/evening|We call first/);
      });

      it("the same form twice is one event, also once delivered; withdrawn or changed is a 409", async () => {
        const o = await packed();
        await o.send();
        const form = { key: randomUUID(), status: "failed_attempt", note: "Nobody home" };
        const [a, b] = await Promise.all([o.add(form), o.add(form)]);
        expect([a.status, b.status]).toEqual([200, 200]);
        expect(b.data.event.id).toBe(a.data.event.id);
        const changed = await o.add({ ...form, note: "Phone off" });
        expect(changed.status).toBe(409);
        expect(changed.data.message).toMatch(/^This form was already saved\./);
        await o.deliver();
        expect((await o.add(form)).status).toBe(200);
        expect(await shipping().listShipmentEvents({})).toHaveLength(1);
        expect(await audits("parcel.event_add")).toHaveLength(1);

        // Withdrawing works on a delivered parcel, and twice is once.
        expect((await o.withdraw(a.data.event.id)).status).toBe(200);
        expect((await o.withdraw(a.data.event.id)).status).toBe(200);
        const withdrawn = await audits("parcel.event_withdraw");
        expect(withdrawn).toHaveLength(1);
        expect(JSON.stringify(withdrawn)).not.toContain("Nobody");
        expect((await o.add(form)).status).toBe(409);
        expect((await o.list()).parcels[0].events).toEqual([]);
        expect((await o.lookup()).shipments[0].events).toEqual([]);
      });

      it("two forms with the same news: refused within 10 minutes, one event when at once", async () => {
        const o = await packed();
        await o.send();
        const base = Date.now() - 30 * MIN;
        const at = (min: number, more: object = {}) =>
          o.add({
            status: "at_hub",
            branch: "Sylhet",
            happened_at: new Date(base + min * MIN).toISOString(),
            ...more,
          });
        expect((await at(0)).status).toBe(200);
        for (const min of [-10, -1, 1, 10]) {
          expect([min, (await at(min)).status]).toEqual([min, 409]);
        }
        expect((await at(1, { branch: " sylhet" })).status).toBe(409);
        expect((await at(1, { branch: "Khulna" })).status).toBe(200);
        expect((await at(1, { branch: null })).status).toBe(200);
        expect((await at(11)).status).toBe(200);
        expect((await at(-11)).status).toBe(200);
        // Two notes may follow each other.
        for (let i = 0; i < 2; i++) expect((await o.add({ note: NOTE })).status).toBe(200);

        const both = await Promise.all([
          o.add({ status: "failed_attempt" }),
          o.add({ status: "failed_attempt" }),
        ]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      });

      it("what is refused: bad input, times, API and test bookings, delivered, cancelled, pickup", async () => {
        const o = await packed();
        await o.send();
        const iso = (min: number) => new Date(Date.now() + min * MIN).toISOString();
        for (const body of [
          {},
          { status: "delivered" },
          { status: "returned" },
          { branch: "Sylhet" },
          { note: "x", branch: "Sylhet" },
          { note: "  " },
          { status: "at_hub", note_public: true },
          { note: "x".repeat(501) },
          { status: "at_hub", branch: "x".repeat(81) },
          { status: "at_hub", happened_at: iso(5) },
          { status: "at_hub", happened_at: iso(-120) },
          { status: "at_hub", key: "not-a-uuid" },
          { status: "at_hub", created_by: "user_spoofed" },
        ]) {
          expect([body, (await o.add(body)).status]).toEqual([body, 400]);
        }

        const booking = { courier: "pathao", consignment_id: "C1", tracking_number: "C1" };
        const can = async () => [
          (await o.add({ status: "at_hub" })).status,
          (await o.add({ note: "seen", note_public: true })).status,
          (await o.add({ note: "internal" })).status,
        ];
        await o.setParcel({
          metadata: { courier: "Pathao", courier_booking: { ...booking, status: "in_transit" } },
        });
        expect(await can()).toEqual([400, 200, 200]);
        await o.setParcel({
          metadata: { courier_booking: { ...booking, status: "in_transit", sandbox: true } },
        });
        expect(await can()).toEqual([400, 400, 200]);
        await o.setParcel({ metadata: { courier: "own_delivery", courier_booking: null } });
        await o.deliver();
        expect(await can()).toEqual([400, 200, 200]);
        await o.setParcel({ canceled_at: new Date() });
        expect(await can()).toEqual([400, 400, 400]);

        const pickup = await packed({ pickup: true });
        expect((await pickup.add({ note: "x" })).status).toBe(400);
      });

      it("the parcel must be the order's, the event the parcel's; only staff who may send parcels there", async () => {
        const o = await packed();
        const other = await packed();
        await o.send();
        const event = (await o.add({ status: "at_hub" })).data.event.id;
        const crossed = `/admin/orders/${other.order.id}/fulfillments/${o.parcel.id}/events`;
        const head = opts(o.manager.headers);
        expect((await api.post(crossed, { key: randomUUID(), note: "x" }, head)).status).toBe(404);
        expect((await api.delete(`${crossed}/${event}`, head)).status).toBe(404);
        expect((await other.withdraw(event)).status).toBe(404);

        const sales = await staffUser(o.container, "sales_showroom");
        expect((await o.add({ note: "x" }, o.parcel.id, sales.headers)).status).toBe(403);
        expect((await o.withdraw(event, o.parcel.id, sales.headers)).status).toBe(403);

        // Limited to another location than the parcel's.
        const far = await o.container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Another shop" });
        const warehouse = await staffUser(o.container, "warehouse_stock");
        const limit = (location: string) =>
          o.container
            .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
            .setUserRole(warehouse.user.id, "warehouse_stock", location);
        await limit(far.id);
        expect((await o.add({ note: "x" }, o.parcel.id, warehouse.headers)).status).toBe(403);
        expect((await o.withdraw(event, o.parcel.id, warehouse.headers)).status).toBe(403);
        await limit(o.parcel.location_id);
        expect((await o.add({ note: "x" }, o.parcel.id, warehouse.headers)).status).toBe(200);
        expect((await o.withdraw(event, o.parcel.id, warehouse.headers)).status).toBe(200);
      });

      it("two parcels: the order is out for delivery while one of them is; a test booking is none", async () => {
        const o = await packed({ quantity: 2 });
        const second = await o.pack();
        await o.send();
        await o.send(second);
        expect((await o.add({ status: "failed_attempt" })).status).toBe(200);
        expect((await o.lookup()).status).toBe("shipped");
        const out = await o.add({ status: "out_for_delivery" }, second.id);
        expect(await o.lookup()).toMatchObject({
          status: "out_for_delivery",
          out_for_delivery_at: out.data.event.happened_at,
        });
        // The first one by API, still on its way: the second decides.
        const booked = (more: object) =>
          o.setParcel({
            metadata: {
              courier: "Pathao",
              courier_booking: { courier: "pathao", consignment_id: "C1", ...more },
            },
          });
        await booked({ status: "in_transit" });
        expect((await o.lookup()).status).toBe("out_for_delivery");
        await o.withdraw(out.data.event.id, second.id);
        expect((await o.lookup()).status).toBe("shipped");
        await booked({ status: "out_for_delivery" });
        expect((await o.lookup()).status).toBe("out_for_delivery");
        await booked({ status: "out_for_delivery", sandbox: true });
        expect((await o.lookup()).status).toBe("shipped");
      });

      it("an order from before with its own mark: still out for delivery, packed or sent", async () => {
        const o = await packed();
        const mark = "2026-12-20T04:00:00.000Z";
        await o.container
          .resolve(Modules.ORDER)
          .updateOrders(o.order.id, { metadata: { tracking: { out_for_delivery_at: mark } } });
        const shown = { status: "out_for_delivery", out_for_delivery_at: mark };
        expect(await o.lookup()).toMatchObject(shown);
        await o.send();
        expect(await o.lookup()).toMatchObject(shown);
        expect((await o.add({ status: "failed_attempt" })).status).toBe(200);
        expect(await o.lookup()).toMatchObject({ status: "shipped", out_for_delivery_at: null });
      });

      it("waits for the order's lock; without an audit entry there is no event", async () => {
        const o = await packed();
        await o.send();
        let answered = false;
        const [waiting] = await withOrderMetadataLock(o.container, o.order.id, async () => {
          const started = o.add({ note: "x" }).then((r: { status: number }) => {
            answered = true;
            return r;
          });
          await new Promise((r) => setTimeout(r, 700));
          expect(answered).toBe(false);
          return [started]; // in a list: a promise returned bare would be waited for in the lock
        });
        expect((await waiting!).status).toBe(200);

        const log = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest.spyOn(log, "createAuditEntries").mockRejectedValue(new Error("no log"));
        try {
          expect((await o.add({ status: "at_hub" })).status).toBe(500);
        } finally {
          spy.mockRestore();
        }
        expect(await shipping().listShipmentEvents({ status: "at_hub" })).toEqual([]);
      });

      it("personal data: exported with internal notes; the erase takes every note, also of a cancelled parcel", async () => {
        const o = await packed();
        const customer = await o.container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "parcel-events@example.test" });
        const orders = o.container.resolve(Modules.ORDER);
        await orders.updateOrders(o.order.id, { customer_id: customer.id });
        await o.send();
        const both = { status: "at_hub", branch: "Sylhet", note: NOTE, note_public: true };
        expect((await o.add(both)).status).toBe(200);
        expect((await o.add({ note: NOTE })).status).toBe(200);
        const gone = await o.add({ note: NOTE });
        expect((await o.withdraw(gone.data.event.id)).status).toBe(200);
        await o.setParcel({ canceled_at: new Date() });
        await orders.updateOrders(o.order.id, { status: "canceled" });

        const owner = await staffUser(o.container, "owner");
        const base = `/admin/customers/${customer.id}`;
        const exported = await api.get(`${base}/personal-data`, opts(owner.headers));
        expect(exported.data.parcel_events).toHaveLength(3);
        expect(exported.data.parcel_events[0]).toMatchObject({ note: NOTE });
        const erased = await api.post(`${base}/erase`, { confirm: "ERASE" }, opts(owner.headers));
        expect([erased.status, erased.data.erased?.parcel_notes]).toEqual([200, 3]);
        const left = await shipping().listShipmentEvents({}, { withDeleted: true });
        expect(left).toHaveLength(1);
        expect(left[0]).toMatchObject({
          status: "at_hub",
          branch: "Sylhet",
          note: null,
          note_public: false,
        });
      });

      it("the database itself refuses what the rules do not allow", async () => {
        const row = {
          fulfillment_id: "ful_x",
          status: null,
          branch: null,
          note: null,
          note_public: false,
          happened_at: new Date(),
          created_by: null,
        };
        const insert = (over: object) =>
          shipping().insertEvent({ ...row, id: `shev_${randomUUID()}`, ...over });
        for (const over of [
          {},
          { status: "delivered" },
          { note: "x", branch: "Sylhet" },
          { status: "at_hub", note_public: true },
          { status: "at_hub", branch: "  " },
          { note: "x".repeat(501) },
        ]) {
          await expect(insert(over)).rejects.toThrow(/check/);
        }
        expect(await insert({ id: "shev_same", note: "x" })).toBe(true);
        expect(await insert({ id: "shev_same", note: "x" })).toBe(false);
      });
    });
  },
});
