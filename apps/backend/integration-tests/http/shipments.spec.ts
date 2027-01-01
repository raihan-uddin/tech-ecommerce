import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { syncCourierStatuses } from "../../src/lib/courier-api/booking";
import { CourierError } from "../../src/lib/courier-api/provider";
import type { courierPerformance } from "../../src/lib/courier-performance";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import type { codToCollect, ShipmentRow } from "../../src/lib/shipments-list";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { SHIPPING_MODULE } from "../../src/modules/shipping";
import type ShippingModuleService from "../../src/modules/shipping/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("shipments (#492)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let courier: ReturnType<typeof installFakeCourier>;
      beforeEach(async () => {
        await seedRoles(getContainer());
        courier = installFakeCourier();
      });
      afterEach(() => courier.remove());

      type Staff = { headers: object };
      const list = async (staff: Staff, query = "") =>
        (await api.get(`/admin/shipments${query}`, opts(staff.headers))) as {
          status: number;
          data: {
            shipments: ShipmentRow[];
            count: number;
            counts: Record<string, number>;
            cod: ReturnType<typeof codToCollect>;
            couriers: string[];
            own_location: boolean;
            from?: string;
            to?: string;
          };
        };

      /** An order with everything packed as one parcel. */
      async function packed(container: MedusaContainer, staff: Staff, pickup = false) {
        const { order } = await placeOrder(api, container, {
          option: pickup ? STORE_PICKUP : DELIVERY_DHAKA,
          provider: pickup ? SHOWROOM_PROVIDER : COD_PROVIDER,
        });
        const read = async (fields: string[]) =>
          (
            await container
              .resolve(ContainerRegistrationKeys.QUERY)
              .graph({ entity: "order", fields, filters: { id: order.id } })
          ).data[0] as unknown as {
            total: number;
            items: { id: string; quantity: number }[];
            fulfillments: { id: string; location_id: string }[];
          };
        const { items, total } = await read(["total", "items.id", "items.quantity"]);
        const lines = items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const res = await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items: lines },
          opts(staff.headers),
        );
        expect(res.status).toBe(200);
        const { fulfillments } = await read(["fulfillments.id", "fulfillments.location_id"]);
        const [f] = fulfillments;
        return { order, lines, total: Number(total), id: f!.id, location: f!.location_id };
      }

      async function connect(container: MedusaContainer) {
        const { settings, secrets, errors } = prepareValues(
          FAKE_COURIER,
          CONNECTORS[FAKE_COURIER]!,
          FAKE_VALUES,
        );
        expect(errors).toEqual([]);
        await updateConnectorWorkflow(container).run({
          input: {
            slug: FAKE_COURIER,
            actor: { user_id: null, role: null },
            settings,
            secrets,
          },
        });
      }

      it("counters and rows follow each parcel, sent by hand or booked by API; filters", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const hand = await packed(container, manager);
        const booked = await packed(container, manager);
        const waiting = await packed(container, manager);
        await packed(container, manager, true); // a pickup has no parcel to deliver
        const cancelled = await packed(container, manager);
        expect(
          (
            await api.post(
              `/admin/orders/${cancelled.order.id}/fulfillments/${cancelled.id}/cancel`,
              {},
              opts(manager.headers),
            )
          ).status,
        ).toBe(200);

        const before = await list(manager);
        expect(before.status).toBe(200);
        expect(before.data).toMatchObject({
          count: 3,
          counts: { all: 3, waiting: 3, on_the_way: 0 },
          cod: { total: 0, unsure: 0, tests: 0 },
          own_location: false,
        });

        const shipped = await api.post(
          `/admin/orders/${hand.order.id}/fulfillments/${hand.id}/shipments`,
          {
            items: hand.lines,
            labels: [{ tracking_number: "HAND-1", tracking_url: "", label_url: "" }],
            additional_data: { courier: "Sundarban Courier" },
          },
          opts(manager.headers),
        );
        expect(shipped.status).toBe(200);
        await connect(container);
        const bulk = await api.post(
          "/admin/courier-bookings",
          {
            courier: FAKE_COURIER,
            parcels: [{ order_id: booked.order.id, fulfillment_id: booked.id }],
          },
          opts(manager.headers),
        );
        expect(bulk.data.results).toEqual([expect.objectContaining({ ok: true })]);

        const after = await list(manager);
        const row = (id: string) => after.data.shipments.find((s) => s.id === id);
        expect(row(hand.id)).toMatchObject({
          order_id: hand.order.id,
          display_id: hand.order.display_id,
          group: "on_the_way",
          by_hand: true,
          bookable: false,
          courier: "Sundarban Courier",
          tracking_number: "HAND-1",
          cod_amount: hand.total,
          customer: "Test Shopper",
          area: "Dhaka",
        });
        expect(row(booked.id)).toMatchObject({
          group: "booked",
          by_hand: false,
          bookable: false,
          courier: FAKE_COURIER,
          raw_status: "created",
          cod_amount: booked.total,
        });
        expect(row(waiting.id)).toMatchObject({ group: "waiting", bookable: true, courier: null });
        expect(after.data).toMatchObject({
          count: 3,
          counts: { all: 3, waiting: 1, booked: 1, on_the_way: 1 },
          cod: { total: hand.total + booked.total, unsure: 0, tests: 0 },
          couriers: ["Sundarban Courier", FAKE_COURIER],
        });

        // The courier's next status moves the parcel to another counter.
        courier.state.status = "in_transit";
        await syncCourierStatuses(container);
        expect((await list(manager)).data.counts).toMatchObject({ booked: 0, on_the_way: 2 });

        const ids = async (query: string) => {
          const res = await list(manager, query);
          expect(res.status).toBe(200);
          expect(res.data.count).toBe(res.data.shipments.length);
          return res.data.shipments.map((s) => s.id).sort();
        };
        expect(await ids("?status=waiting")).toEqual([waiting.id]);
        expect(await ids("?courier=none")).toEqual([waiting.id]);
        expect(await ids("?courier=sundarban")).toEqual([hand.id]);
        expect(await ids(`?courier=${FAKE_COURIER}&status=waiting`)).toEqual([]);
        const today = after.data.to!;
        expect(await ids(`?from=${today}&to=${today}`)).toHaveLength(3);
        expect(await ids("?to=2020-01-31")).toEqual([]);
        expect((await list(manager, "?limit=1&offset=1")).data).toMatchObject({ count: 3 });
      });

      it("a page closed half way: the parcel sent is booked once, the next one was not started", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const first = await packed(container, manager);
        const second = await packed(container, manager);
        await connect(container);
        const book = (p: typeof first, signal?: AbortSignal) =>
          api.post(
            "/admin/courier-bookings",
            {
              courier: FAKE_COURIER,
              parcels: [{ order_id: p.order.id, fulfillment_id: p.id }],
            },
            { ...opts(manager.headers), signal },
          );
        const groups = async () =>
          Object.fromEntries(
            (await list(manager)).data.shipments.map((s) => [
              s.id,
              [s.group, s.bookable, s.booking_unclear],
            ]),
          );
        const asked = () => courier.calls.filter((c) => c.startsWith("book "));

        // The browser goes away while the courier is still working on the first parcel.
        courier.state.bookMs = 3000;
        const page = new AbortController();
        const left = book(first, page.signal).catch(() => "gone");
        while (!asked().length) await new Promise((r) => setTimeout(r, 50));
        page.abort();
        expect(await left).toBe("gone");
        expect(await groups()).toEqual({
          [first.id]: ["waiting", true, true], // not certain yet, and the screen says so
          [second.id]: ["waiting", true, false],
        });

        // Staff open the screen again and book both: the first waits for its own booking.
        const again = await book(first);
        expect(again.data.results).toEqual([
          {
            fulfillment_id: first.id,
            ok: false,
            message: expect.stringMatching(/already shipped/),
          },
        ]);
        expect(asked()).toHaveLength(1);
        courier.state.bookMs = 0;
        expect((await book(second)).data.results).toEqual([expect.objectContaining({ ok: true })]);
        expect(asked()).toHaveLength(2);
        expect(await groups()).toEqual({
          [first.id]: ["booked", false, false],
          [second.id]: ["booked", false, false],
        });
      });

      it("bulk booking: an unclear answer is told apart from a refusal, also on the next try", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const parcel = await packed(container, manager);
        await connect(container);
        const book = async () => {
          const res = await api.post(
            "/admin/courier-bookings",
            {
              courier: FAKE_COURIER,
              parcels: [{ order_id: parcel.order.id, fulfillment_id: parcel.id }],
            },
            opts(manager.headers),
          );
          return res.data.results;
        };
        const failed = { fulfillment_id: parcel.id, ok: false };

        courier.state.refuse.book = "The area is wrong.";
        expect(await book()).toEqual([{ ...failed, message: "The area is wrong." }]);

        courier.state.refuse.book = undefined;
        courier.state.fail = new CourierError("Test courier did not answer.");
        expect(await book()).toEqual([
          {
            ...failed,
            message: expect.stringMatching(/did not answer.*may still have been booked/),
            unclear: true,
          },
        ]);
        expect(await book()).toEqual([
          { ...failed, message: expect.stringMatching(/got no clear answer/), unclear: true },
        ]);
        expect(courier.calls.filter((c) => c.startsWith("book "))).toHaveLength(2);
      });

      it("a parcel the courier took but that could not be marked shipped is not certain", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const parcel = await packed(container, manager);
        await connect(container);
        const book = () =>
          api.post(
            "/admin/courier-bookings",
            {
              courier: FAKE_COURIER,
              parcels: [{ order_id: parcel.order.id, fulfillment_id: parcel.id }],
            },
            opts(manager.headers),
          );
        const setStatus = (status: "canceled" | "pending") =>
          container.resolve(Modules.ORDER).updateOrders(parcel.order.id, { status });

        // The shipment step refuses a cancelled order.
        courier.state.bookMs = 1000;
        const booking = book();
        while (!courier.calls.length) await new Promise((r) => setTimeout(r, 50));
        await setStatus("canceled");
        const res = await booking;
        expect(res.status).toBe(200);
        expect(res.data.results).toEqual([
          { fulfillment_id: parcel.id, ok: false, message: expect.any(String), unclear: true },
        ]);
        expect((await list(manager)).data.shipments[0]).toMatchObject({ group: "booked" });

        // The next try finishes the saved booking; the courier is not asked again.
        await setStatus("pending");
        expect((await book()).data.results).toEqual([expect.objectContaining({ ok: true })]);
        expect(courier.calls.filter((c) => c.startsWith("book "))).toHaveLength(1);
      });

      it("own delivery: on the way, its own filter and its own cash", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const own = await packed(container, manager);
        const sent = await api.post(
          `/admin/orders/${own.order.id}/fulfillments/${own.id}/shipments`,
          {
            items: own.lines,
            labels: [],
            additional_data: { courier: "own_delivery", carried_by: "Test Rider" },
          },
          opts(manager.headers),
        );
        expect(sent.status).toBe(200);
        const { data } = await list(manager, "?courier=own_delivery");
        expect(data).toMatchObject({
          count: 1,
          counts: { on_the_way: 1, waiting: 0 },
          cod: { total: 0, unsure: 0, tests: 0, own: { total: own.total, unsure: 0 } },
          couriers: ["Own delivery"],
        });
        expect(data.shipments[0]).toMatchObject({
          own_delivery: true,
          carried_by: "Test Rider",
          courier: "Own delivery",
          tracking_number: null,
        });
      });

      it("performance: the same parcels as the list, counted per courier (issue 581)", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const figures = async (staff: Staff) =>
          (await api.get("/admin/shipments/performance", opts(staff.headers))) as {
            status: number;
            data: ReturnType<typeof courierPerformance> & {
              capped: boolean;
              from: string;
              to: string;
              own_location: boolean;
            };
          };
        const post = async (path: string, body: object) => {
          const res = await api.post(path, body, opts(manager.headers));
          expect([path, res.status, res.data]).toEqual([path, 200, expect.anything()]);
        };
        const send = (p: Awaited<ReturnType<typeof packed>>, courier: string) =>
          post(`/admin/orders/${p.order.id}/fulfillments/${p.id}/shipments`, {
            items: p.lines,
            labels:
              courier === "own_delivery"
                ? []
                : [{ tracking_number: `T-${p.id.slice(-5)}`, tracking_url: "", label_url: "" }],
            additional_data: { courier },
          });
        const deliver = (p: Awaited<ReturnType<typeof packed>>) =>
          post(`/admin/orders/${p.order.id}/fulfillments/${p.id}/mark-as-delivered`, {});

        const arrived = await packed(container, manager);
        const lost = await packed(container, manager);
        const out = await packed(container, manager);
        const own = await packed(container, manager);
        await packed(container, manager); // waits for a courier
        await packed(container, manager, true); // a pickup
        for (const p of [arrived, lost, out]) await send(p, "Sundarban Courier");
        await send(own, "own_delivery");

        // A failed attempt stays on record after the parcel was delivered; a withdrawn one does not.
        const attempt = async (p: typeof arrived) => {
          await post(`/admin/orders/${p.order.id}/fulfillments/${p.id}/events`, {
            key: crypto.randomUUID(),
            status: "failed_attempt",
          });
        };
        await attempt(arrived);
        await attempt(own);
        const shipping = container.resolve<ShippingModuleService>(SHIPPING_MODULE);
        const [wrong] = await shipping.listShipmentEvents({ fulfillment_id: own.id });
        await shipping.softDeleteShipmentEvents([wrong!.id]);
        await deliver(arrived);
        await deliver(own);
        await container.resolve(Modules.FULFILLMENT).updateFulfillment(arrived.id, {
          shipped_at: new Date(Date.now() - 2 * 86_400_000),
        });
        await post(`/admin/orders/${lost.order.id}/fulfillments/${lost.id}/not-arrived`, {
          result: "lost",
          note: "Test: the courier lost it",
        });

        const { status, data } = await figures(manager);
        expect(status).toBe(200);
        expect(data).toMatchObject({ tests: 0, cancelled: 0, capped: false, own_location: false });
        expect(data.couriers).toEqual([
          {
            courier: "Sundarban Courier",
            parcels: 3,
            open: 1,
            booked: 0,
            delivered: 1,
            returned: 1,
            lost: 1,
            failed: 1,
            by_api: 0,
            days: 2,
            timed: 1,
          },
          expect.objectContaining({
            courier: "Own delivery",
            parcels: 1,
            delivered: 1,
            failed: 0,
            timed: 1,
          }),
        ]);
        // Each figure is what the list shows for the same courier and days.
        for (const c of data.couriers) {
          const q = `?counted=1&courier=${encodeURIComponent(c.courier!)}&from=${data.from}&to=${data.to}`;
          expect((await list(manager, q)).data.counts).toMatchObject({
            all: c.parcels,
            delivered: c.delivered,
            returning: c.returned,
          });
        }
        expect(JSON.stringify(data)).not.toMatch(/01700000000|Shopper|cod_amount/);

        expect((await figures({ headers: {} })).status).toBe(401);
        expect((await figures(await staffUser(container, "writer"))).status).toBe(403);
        // Staff of one location: the parcels packed there.
        const warehouse = await staffUser(container, "warehouse_stock");
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        await rbac.setUserRole(warehouse.user.id, "warehouse_stock", arrived.location);
        expect((await figures(warehouse)).data).toMatchObject({
          couriers: [{ parcels: 3 }, { parcels: 1 }],
          own_location: true,
        });
        const elsewhere = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Another branch" });
        await rbac.setUserRole(warehouse.user.id, "warehouse_stock", elsewhere.id);
        expect((await figures(warehouse)).data).toMatchObject({ couriers: [], own_location: true });
      });

      it("performance: a booking cancelled before pickup is no courier's; the list shows what counts (issue 581)", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        await connect(container);
        const post = async (path: string, body: object) => {
          const res = await api.post(path, body, opts(manager.headers));
          expect([path, res.status, res.data]).toEqual([path, 200, expect.anything()]);
        };
        type P = Awaited<ReturnType<typeof packed>>;
        const url = (p: P) => `/admin/orders/${p.order.id}/fulfillments/${p.id}`;
        const book = (p: P) => post(`${url(p)}/courier-booking`, { courier: FAKE_COURIER });
        const cancel = (p: P) =>
          post(`${url(p)}/courier-booking/cancel`, { reason: "Customer changed mind" });
        const fulfillments = container.resolve(Modules.FULFILLMENT);
        const change = async (p: P, booking: object) => {
          const { metadata } = await fulfillments.retrieveFulfillment(p.id);
          const courier_booking = { ...(metadata!.courier_booking as object), ...booking };
          await fulfillments.updateFulfillment(p.id, {
            metadata: { ...metadata, courier_booking },
          });
        };

        // Picked up, then cancelled: by our staff, and by the courier itself.
        const byUs = await packed(container, manager);
        const byCourier = await packed(container, manager);
        await book(byUs);
        await book(byCourier);
        courier.state.status = "in_transit";
        await syncCourierStatuses(container);
        await cancel(byUs);
        courier.state.status = "cancelled";
        await syncCourierStatuses(container);
        // Never picked up: cancelled, also by the courier; put back in the stock after it; and one
        // from before the store kept the status that a cancel ended.
        const early = await packed(container, manager);
        const refused = await packed(container, manager);
        const back = await packed(container, manager);
        const old = await packed(container, manager);
        await book(refused);
        await syncCourierStatuses(container);
        for (const p of [early, back, old]) {
          await book(p);
          await cancel(p);
        }
        await post(`${url(back)}/not-arrived`, { result: "came_back", sellable: true });
        await change(old, { cancelled_from: null });
        // A test booking, and a parcel that still waits but names a courier.
        const test = await packed(container, manager);
        await book(test);
        await change(test, { sandbox: true });
        const waiting = await packed(container, manager);
        await fulfillments.updateFulfillment(waiting.id, { metadata: { courier: FAKE_COURIER } });

        const res = await api.get("/admin/shipments/performance", opts(manager.headers));
        expect(res.data).toMatchObject({
          couriers: [{ courier: FAKE_COURIER, parcels: 2, open: 0, delivered: 0, returned: 2 }],
          tests: 1,
          cancelled: 4,
        });
        const q = `?courier=${FAKE_COURIER}&from=${res.data.from}&to=${res.data.to}`;
        expect((await list(manager, q)).data.counts).toMatchObject({ all: 8, returning: 6 });
        const counted = await list(manager, `${q}&counted=1`);
        expect(counted.data.counts).toMatchObject({ all: 2, returning: 2, waiting: 0, booked: 0 });
        expect(counted.data.shipments.map((s) => s.id).sort()).toEqual(
          [byUs.id, byCourier.id].sort(),
        );
        expect((await list(manager, "?counted=yes")).status).toBe(400);
      });

      it("permissions: no orders.view is refused; no customers.view hides the phone; limits", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const parcel = await packed(container, manager);

        expect((await list({ headers: {} })).status).toBe(401);
        expect((await list(await staffUser(container, "writer"))).status).toBe(403);
        const [seen] = (await list(manager)).data.shipments;
        expect(seen!.phone).toBe("01700000000");

        const warehouse = await staffUser(container, "warehouse_stock");
        const res = await list(warehouse);
        expect(res.data.shipments).toHaveLength(1);
        expect(res.data.shipments[0]).not.toHaveProperty("phone");
        expect(JSON.stringify(res.data)).not.toMatch(/01700000000|example\.test/);

        // Without the export key: 200 rows and 31 days at a time.
        expect((await list(manager, "?offset=200")).status).toBe(403);
        const wide = await list(manager, "?from=2026-01-01&to=2026-12-31");
        expect(wide.data).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
        const accounts = await staffUser(container, "accounts");
        expect((await list(accounts, "?offset=200")).status).toBe(200);

        // Staff of one location see the parcels packed there.
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        await rbac.setUserRole(warehouse.user.id, "warehouse_stock", parcel.location);
        expect((await list(warehouse)).data).toMatchObject({ count: 1, own_location: true });
        const elsewhere = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Another branch" });
        await rbac.setUserRole(warehouse.user.id, "warehouse_stock", elsewhere.id);
        expect((await list(warehouse)).data).toMatchObject({ count: 0, own_location: true });
      });

      it("refuses filters it does not know", async () => {
        const manager = await staffUser(getContainer(), "order_manager");
        for (const query of [
          "status=lost",
          "from=yesterday",
          "to=2026-13-40",
          "limit=0",
          "limit=500",
          "offset=-1",
        ])
          expect([query, (await list(manager, `?${query}`)).status]).toEqual([query, 400]);
      });
    });
  },
});
