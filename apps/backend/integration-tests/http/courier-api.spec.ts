import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  alreadyBooked,
  BOOKING_UNDER_WAY,
  statusJob,
  syncCourierStatuses,
  type CourierBooking,
} from "../../src/lib/courier-api/booking";
import {
  fakeCouriers,
  PATHAO_CONSIGNMENT,
  PATHAO_VALUES,
  STEADFAST_CONSIGNMENT,
  STEADFAST_TRACKING,
  STEADFAST_VALUES,
} from "../../src/lib/courier-api/__tests__/fixtures";
import { clearPathaoTokens } from "../../src/lib/courier-api/pathao";
import { retry } from "../../src/lib/courier-api/provider";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Courier APIs (#465, #468, #471): book → tracking → status update, and the switched-off path.
// The couriers are a fake on `fetch` (shapes from their API documents); test data only.
const realFetch = global.fetch;

async function configure(container: MedusaContainer, slug: string, values: Record<string, string>) {
  const { settings, secrets, errors } = prepareValues(slug, CONNECTORS[slug]!, values);
  expect(errors).toEqual([]);
  await updateConnectorWorkflow(container).run({
    input: { slug, actor: { user_id: null, role: null }, settings, secrets },
  });
}

type FulfilmentView = {
  id: string;
  shipped_at: string | null;
  delivered_at: string | null;
  metadata: Record<string, unknown> | null;
  labels: { tracking_number: string }[];
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("courier API booking and status", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let courier: ReturnType<typeof fakeCouriers>;

      beforeEach(async () => {
        await seedRoles(getContainer());
        clearPathaoTokens();
        retry.delaysMs = [0, 0];
        courier = fakeCouriers(realFetch);
      });
      afterEach(() => jest.restoreAllMocks());

      /** A Cash on Delivery order with one packed fulfilment, and the staff who handle it. */
      async function packedOrder() {
        const container = getContainer();
        const { order, seeded } = await placeOrder(api, container, {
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
              "fulfillments.labels.tracking_number",
            ],
            filters: { id: order.id },
          });
          return (rows[0] as unknown as { fulfillments: FulfilmentView[] }).fulfillments[0]!;
        };
        const id = (await fulfilment()).id;
        const book = (code: string, headers: object = manager.headers) =>
          api.post(
            `/admin/orders/${order.id}/fulfillments/${id}/courier-booking`,
            { courier: code },
            opts(headers),
          );
        const couriers = async () =>
          (await api.get("/admin/couriers", opts(manager.headers))).data.couriers as {
            code: string;
            api: boolean;
          }[];
        return { container, order, seeded, lines, manager, fulfilment, id, book, couriers };
      }

      it("switched off (no keys): nothing calls a courier and manual booking works as before", async () => {
        const o = await packedOrder();
        expect((await o.couriers()).every((c) => c.api === false)).toBe(true);

        const refused = await o.book("pathao");
        expect(refused.status).toBe(400);
        expect(refused.data.message).toMatch(/not set up/);
        expect((await o.book("redx")).status).toBe(400);
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toEqual([]);

        // Mode "off" with every key saved is still off.
        await configure(o.container, "steadfast", { ...STEADFAST_VALUES, mode: "off" });
        expect((await o.couriers()).every((c) => c.api === false)).toBe(true);
        expect((await o.book("steadfast")).status).toBe(400);
        expect(courier.calls).toEqual([]);

        const manual = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${o.id}/shipments`,
          {
            items: o.lines,
            labels: [{ tracking_number: "PA1234", tracking_url: "", label_url: "" }],
            additional_data: { courier: "Pathao" },
          },
          opts(o.manager.headers),
        );
        expect(manual.status).toBe(200);
        const f = await o.fulfilment();
        expect(f.shipped_at).toBeTruthy();
        expect(f.metadata).toEqual({ courier: "Pathao", cod_amount: expect.any(Number) });
        // A parcel booked by hand is never asked about, even once the API is on.
        await configure(o.container, "pathao", PATHAO_VALUES);
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toEqual([]);
      });

      it("Pathao: one click books and ships; the status job follows the parcel to delivered", async () => {
        const o = await packedOrder();
        // Live mode against the fake: a sandbox booking shows the customer nothing.
        await configure(o.container, "pathao", { ...PATHAO_VALUES, mode: "live" });
        expect((await o.couriers()).filter((c) => c.api).map((c) => c.code)).toEqual(["pathao"]);

        // Sales / Showroom may not fulfil, so may not book.
        const sales = await staffUser(o.container, "sales_showroom");
        expect((await o.book("pathao", sales.headers)).status).toBe(403);
        expect(courier.calls).toEqual([]);

        // An empty change open on the order stops neither the booking nor the delivery (issue 2087).
        const owner = await staffUser(o.container, "owner");
        const beginEdit = async () =>
          expect(
            (await api.post("/admin/order-edits", { order_id: o.order.id }, opts(owner.headers)))
              .status,
          ).toBe(200);
        await beginEdit();
        const booked = await o.book("pathao");
        expect(booked.status).toBe(200);
        expect(booked.data.booking).toMatchObject({
          courier: "pathao",
          consignment_id: PATHAO_CONSIGNMENT,
          tracking_number: PATHAO_CONSIGNMENT,
          status: "packed",
        });
        const order = courier.calls.find((c) => c.url.endsWith("/orders"))!;
        expect(order.body).toMatchObject({
          merchant_order_id: String(o.order.display_id),
          recipient_name: "Test Shopper",
          recipient_phone: "01700000000",
          amount_to_collect: expect.any(Number),
        });
        expect((order.body as { amount_to_collect: number }).amount_to_collect).toBeGreaterThan(0);

        // Courier and tracking number are filled in, as the manual form would.
        let f = await o.fulfilment();
        expect(f.shipped_at).toBeTruthy();
        expect(f.labels.map((l) => l.tracking_number)).toEqual([PATHAO_CONSIGNMENT]);
        expect(f.metadata).toMatchObject({
          courier: "Pathao",
          courier_booking: { consignment_id: PATHAO_CONSIGNMENT },
        });
        // The customer's tracking feed shows it; the booking details stay with staff.
        const lookup = await api.post(
          "/store/orders/lookup",
          { display_id: o.order.display_id, phone: "01700000000" },
          opts({ "x-publishable-api-key": o.seeded.publishableKey }),
        );
        expect(lookup.status).toBe(200);
        expect(lookup.data.order).toMatchObject({
          status: "shipped",
          shipments: [
            {
              courier: "Pathao",
              tracking_number: PATHAO_CONSIGNMENT,
              // Issue 505: the courier's status, without the rest of the booking.
              courier_status: "packed",
              courier_status_at: expect.any(String),
            },
          ],
        });
        expect(JSON.stringify(lookup.data)).not.toContain("courier_booking");
        expect(JSON.stringify(lookup.data)).not.toContain("raw_status");

        // A second click cannot book the parcel again.
        const again = await o.book("pathao");
        expect(again.status).toBe(400);
        expect(courier.calls.filter((c) => c.url.endsWith("/orders"))).toHaveLength(1);

        // One audit entry, ours: who booked, ids only, no address or phone, no keys.
        await new Promise((r) => setTimeout(r, 500)); // core-write entries come after the response
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = (await audit.listAuditEntries({})).filter(
          (e) => JSON.stringify(e).includes("courier-booking") || e.action === "courier.book",
        );
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          action: "courier.book",
          entity_type: "fulfillment",
          entity_id: o.id,
          actor_user_id: o.manager.user.id,
          actor_role: "order_manager",
          after: {
            order_id: o.order.id,
            courier: "pathao",
            consignment_id: PATHAO_CONSIGNMENT,
            tracking_number: PATHAO_CONSIGNMENT,
          },
        });
        const stored = JSON.stringify(await audit.listAuditEntries({}));
        for (const hidden of [
          "01700000000",
          "Road 1",
          PATHAO_VALUES.client_secret,
          PATHAO_VALUES.password,
        ]) {
          expect(stored).not.toContain(hidden);
        }

        // Status job: nothing new → no write; a new status is saved; an outage is tried again.
        expect(await syncCourierStatuses(o.container)).toBe(0);
        courier.state.pathaoStatus = "In_Transit";
        courier.state.next = [courier.json(500, {}), courier.json(500, {}), courier.json(500, {})];
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(await syncCourierStatuses(o.container)).toBe(1);
        f = await o.fulfilment();
        expect(f.metadata).toMatchObject({
          courier: "Pathao",
          courier_booking: { status: "in_transit", raw_status: "In_Transit" },
        });
        expect(f.delivered_at).toBeNull();
        // The customer finds the parcel by its tracking number and sees the new status.
        const moving = await api.post(
          "/store/orders/lookup",
          { tracking_number: PATHAO_CONSIGNMENT, phone: "01700000000" },
          opts({ "x-publishable-api-key": o.seeded.publishableKey }),
        );
        expect(moving.data.order.shipments[0]).toMatchObject({ courier_status: "in_transit" });
        expect(JSON.stringify(moving.data)).not.toContain("In_Transit");

        await beginEdit();
        courier.state.pathaoStatus = "Delivered";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        expect(
          (await audit.listAuditEntries({ action: "order.empty_change_ended" }))
            .map((e) => [e.source, e.actor_user_id])
            .sort(),
        ).toEqual([
          ["medusa", o.manager.user.id],
          ["system", null],
        ]);
        f = await o.fulfilment();
        expect(f.delivered_at).toBeTruthy();
        expect(f.metadata).toMatchObject({ courier_booking: { status: "delivered" } });
        expect(
          await audit.listAuditEntries({ action: "courier.delivered", entity_id: o.id }),
        ).toHaveLength(1);
        // Delivered is final: the job stops asking.
        const before = courier.calls.length;
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect(courier.calls).toHaveLength(before);
      });

      it("a courier failure ships nothing, says why, and the manual form still works", async () => {
        const o = await packedOrder();
        await configure(o.container, "steadfast", STEADFAST_VALUES);
        courier.state.next = [
          courier.json(400, {
            status: 400,
            errors: { recipient_address: ["Address is too short."] },
          }),
        ];
        const failed = await o.book("steadfast");
        expect(failed.status).toBe(422);
        expect(failed.data.message).toBe(
          "Steadfast did not book the parcel. Address is too short.",
        );
        expect(failed.data.message).not.toContain(STEADFAST_VALUES.api_key);
        let f = await o.fulfilment();
        expect(f.shipped_at).toBeNull();
        expect(f.metadata?.courier_booking).toBeUndefined();
        // A clear refusal booked nothing, so nothing blocks the next attempt.
        expect(f.metadata?.courier_booking_pending ?? null).toBeNull();

        const manual = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${o.id}/shipments`,
          {
            items: o.lines,
            labels: [{ tracking_number: "SF-HAND-1", tracking_url: "", label_url: "" }],
            additional_data: { courier: "Steadfast" },
          },
          opts(o.manager.headers),
        );
        expect(manual.status).toBe(200);
        f = await o.fulfilment();
        expect(f.labels.map((l) => l.tracking_number)).toEqual(["SF-HAND-1"]);
      });

      it("stopped between the courier's answer and the shipment: only the booked number may go on", async () => {
        const o = await packedOrder();
        await configure(o.container, "steadfast", STEADFAST_VALUES);
        const ship = (tracking_number: string) =>
          api.post(
            `/admin/orders/${o.order.id}/fulfillments/${o.id}/shipments`,
            {
              items: o.lines,
              labels: [{ tracking_number, tracking_url: "", label_url: "" }],
              additional_data: { courier: "Steadfast" },
            },
            opts(o.manager.headers),
          );
        // The audit entry is written in that gap: staff ship by hand there, then the booking dies.
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const write = audit.createAuditEntries.bind(audit) as (...a: unknown[]) => Promise<never>;
        let inTheGap: { status: number; data: { message: string } } | undefined;
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockImplementation(async (...args: unknown[]) => {
            if (!JSON.stringify(args).includes('"courier.book"')) return write(...args);
            inTheGap = await ship("SF-HAND-1");
            throw new Error("stopped here");
          });
        expect((await o.book("steadfast")).status).toBe(500);
        spy.mockRestore();
        expect(inTheGap?.status).toBe(400);
        expect(inTheGap?.data.message).toBe(BOOKING_UNDER_WAY);

        const f = await o.fulfilment();
        expect(f.shipped_at).toBeNull();
        const booking = f.metadata!.courier_booking as CourierBooking;
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(o.id, {
          metadata: {
            courier_booking: {
              ...booking,
              booked_at: new Date(Date.now() - 131_000).toISOString(),
            },
          },
        });
        const other = await ship("SF-HAND-1");
        expect(other.status).toBe(400);
        expect(other.data.message).toBe(alreadyBooked(booking.tracking_number));
        expect((await ship(booking.tracking_number)).status).toBe(200);
        expect((await o.fulfilment()).labels.map((l) => l.tracking_number)).toEqual([
          booking.tracking_number,
        ]);
        expect(courier.calls.filter((c) => c.url.endsWith("/create_order"))).toHaveLength(1);
      });

      it("Steadfast: books with the tracking code and follows the status", async () => {
        const o = await packedOrder();
        await configure(o.container, "steadfast", STEADFAST_VALUES);
        const booked = await o.book("steadfast");
        expect(booked.status).toBe(200);
        expect(courier.calls[0]!.body).toMatchObject({
          invoice: String(o.order.display_id), // also: a shop without the switch of issue 2271
          recipient_phone: "01700000000",
        });
        let f = await o.fulfilment();
        expect(f.labels.map((l) => l.tracking_number)).toEqual([STEADFAST_TRACKING]);
        expect(f.metadata).toMatchObject({
          courier: "Steadfast",
          courier_booking: { consignment_id: String(STEADFAST_CONSIGNMENT), status: "packed" },
        });

        courier.state.steadfastStatus = "delivered_approval_pending"; // not mapped: status kept
        expect(await syncCourierStatuses(o.container)).toBe(1);
        f = await o.fulfilment();
        expect(f.metadata).toMatchObject({
          courier_booking: { status: "packed", raw_status: "delivered_approval_pending" },
        });
        expect(f.delivered_at).toBeNull();

        courier.state.steadfastStatus = "delivered";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        expect((await o.fulfilment()).delivered_at).toBeTruthy();
      });

      it("a lost answer never books twice: the next attempt waits for staff to check the portal", async () => {
        const o = await packedOrder();
        await configure(o.container, "steadfast", STEADFAST_VALUES);
        const reference = String(o.order.display_id);
        const created = () => courier.calls.filter((c) => c.url.endsWith("/create_order"));

        // The request reaches the courier but its answer is lost.
        courier.state.next = [new Error("socket hang up")];
        const lost = await o.book("steadfast");
        expect(lost.status).toBe(422);
        expect(lost.data.message).toContain(`check the courier portal for reference ${reference}`);
        let f = await o.fulfilment();
        expect(f.shipped_at).toBeNull();
        expect(f.metadata).toMatchObject({
          courier_booking_pending: { courier: "steadfast", reference },
        });

        // A second click is refused before any courier call.
        const blocked = await o.book("steadfast");
        expect(blocked.status).toBe(400);
        expect(blocked.data.message).toBe(
          `An earlier booking got no clear answer. Check the courier portal for reference ${reference} before booking again.`,
        );
        expect(created()).toHaveLength(1);

        // Sales / Showroom cannot clear it; staff who may fulfil can, and it is audited.
        const sales = await staffUser(o.container, "sales_showroom");
        const again = (headers: object) =>
          api.post(
            `/admin/orders/${o.order.id}/fulfillments/${o.id}/courier-booking`,
            { courier: "steadfast", checked: true },
            opts(headers),
          );
        expect((await again(sales.headers)).status).toBe(403);
        expect(created()).toHaveLength(1);
        expect((await again(o.manager.headers)).status).toBe(200);
        expect(created()).toHaveLength(2);
        f = await o.fulfilment();
        expect(f.shipped_at).toBeTruthy();
        expect(f.metadata?.courier_booking_pending ?? null).toBeNull();
        expect(f.metadata).toMatchObject({ courier_booking: { courier: "steadfast" } });
        const audit = o.container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [entry] = await audit.listAuditEntries({ action: "courier.book_again" });
        expect(entry).toMatchObject({
          entity_id: o.id,
          actor_user_id: o.manager.user.id,
          before: { courier: "steadfast", reference },
          after: { order_id: o.order.id, courier: "steadfast", reference },
        });
      });

      it("the status job reaches every API parcel, however many parcels were shipped by hand", async () => {
        const api1 = await packedOrder();
        await configure(api1.container, "pathao", PATHAO_VALUES);
        expect((await api1.book("pathao")).status).toBe(200);
        // Parcels shipped by hand, before and after, fill the first pages.
        for (const n of [1, 2, 3]) {
          const o = await packedOrder();
          const manual = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${o.id}/shipments`,
            {
              items: o.lines,
              labels: [{ tracking_number: `HAND-${n}`, tracking_url: "", label_url: "" }],
              additional_data: { courier: "RedX" },
            },
            opts(o.manager.headers),
          );
          expect(manual.status).toBe(200);
        }
        const api2 = await packedOrder();
        expect((await api2.book("pathao")).status).toBe(200);

        const pageSize = statusJob.pageSize;
        statusJob.pageSize = 2;
        try {
          courier.calls.length = 0;
          courier.state.pathaoStatus = "In_Transit";
          expect(await syncCourierStatuses(api1.container)).toBe(2);
          // Only the two API parcels were asked about.
          expect(courier.calls.filter((c) => c.url.endsWith("/info"))).toHaveLength(2);
          for (const o of [api1, api2]) {
            expect((await o.fulfilment()).metadata).toMatchObject({
              courier_booking: { status: "in_transit" },
            });
          }
        } finally {
          statusJob.pageSize = pageSize;
        }
      });
    });
  },
});
