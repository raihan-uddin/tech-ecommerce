import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COURIER_STATUSES } from "../courier-api/provider";
import { eventId, refuseEvent } from "../parcel-events";
import { orderOutForDelivery, parcelStatus, type CurrentEvents } from "../parcel-status";
import { EVENT_CHECKS, STAFF_EVENT_STATUSES } from "../../modules/shipping/models/shipment-event";

// Parcel events (issue 483): the current status of a parcel and an order, and what is refused.

const SENT = "2026-12-22T04:00:00.000Z";
const TICK = "2026-12-23T04:00:00.000Z";
const AT = "2026-12-24T04:00:00.000Z";
const ticked = { metadata: { tracking: { out_for_delivery_at: TICK } } };
const booked = (status: string, more: object = {}) => ({
  courier_booking: { consignment_id: "C1", status, status_at: AT, ...more },
});
const events = (...of: [string, string][]): CurrentEvents =>
  new Map(of.map(([id, status]) => [id, { status: status as "at_hub", happened_at: AT }]));
const none = events();

describe("parcelStatus: the first that applies", () => {
  const sent = { id: "f1", shipped_at: SENT };

  it("delivered, API booking, staff's last event, the order's old tick, handed over, waiting", () => {
    const all = events(["f1", "failed_attempt"]);
    const f = { ...sent, metadata: booked("in_transit") };
    expect(parcelStatus(ticked, { ...f, delivered_at: AT }, all)).toEqual({
      status: "delivered",
      at: AT,
    });
    expect(parcelStatus(ticked, f, all)).toEqual({ status: "in_transit", at: AT });
    expect(parcelStatus(ticked, sent, all)).toEqual({ status: "failed_attempt", at: AT });
    expect(parcelStatus(ticked, sent, none)).toEqual({ status: "out_for_delivery", at: TICK });
    expect(parcelStatus({}, sent, none)).toEqual({ status: "handed_to_courier", at: SENT });
    expect(parcelStatus(ticked, { id: "f1" }, none)).toBeNull();
  });

  it("a booking cancelled before the parcel left by hand does not count (issue 1882)", () => {
    const e = events(["f1", "out_for_delivery"]);
    for (const sandbox of [undefined, true]) {
      const metadata = booked("cancelled", { status_at: "2026-12-21T04:00:00.000Z", sandbox });
      const f = { ...sent, created_at: SENT, metadata };
      expect(parcelStatus({}, f, none)).toEqual({ status: "handed_to_courier", at: SENT });
      expect(parcelStatus({}, f, e)).toEqual({ status: "out_for_delivery", at: AT });
      expect(orderOutForDelivery({ fulfillments: [f] }, e)).toEqual({ at: AT });
      const status = "at_hub" as const;
      expect(refuseEvent({ status: "pending" }, f, { status, note_public: true })).toBeNull();
    }
  });
});

describe("orderOutForDelivery", () => {
  const f1 = { id: "f1", shipped_at: SENT };
  const f2 = { id: "f2", shipped_at: SENT };

  it("when any parcel is; cancelled parcels and test bookings do not count", () => {
    const e = events(["f1", "out_for_delivery"], ["f2", "failed_attempt"]);
    expect(orderOutForDelivery({ fulfillments: [f1, f2] }, e)).toEqual({ at: AT });
    expect(orderOutForDelivery({ fulfillments: [{ ...f1, canceled_at: AT }, f2] }, e)).toBeNull();
    const test = { ...f1, metadata: booked("out_for_delivery", { sandbox: true }) };
    expect(orderOutForDelivery({ fulfillments: [test, f2] }, none)).toBeNull();
  });

  it("one parcel by API and one by hand, with different statuses", () => {
    const api = (status: string) => ({ ...f1, metadata: booked(status) });
    const e = events(["f2", "at_hub"]);
    expect(orderOutForDelivery({ fulfillments: [api("out_for_delivery"), f2] }, e)).toEqual({
      at: AT, // the booking's own time
    });
    expect(orderOutForDelivery({ fulfillments: [api("in_transit"), f2] }, e)).toBeNull();
    const out = events(["f2", "out_for_delivery"]);
    expect(orderOutForDelivery({ fulfillments: [api("in_transit"), f2] }, out)).toEqual({ at: AT });
  });

  it("an old tick counts for sent parcels, and while none was sent", () => {
    expect(orderOutForDelivery({ ...ticked, fulfillments: [] }, none)).toEqual({ at: TICK });
    expect(orderOutForDelivery({ ...ticked, fulfillments: [{ id: "f1" }] }, none)).toEqual({
      at: TICK,
    });
    expect(orderOutForDelivery({ ...ticked, fulfillments: [f1] }, none)).toEqual({ at: TICK });
    // Staff entered something newer about the only parcel that left.
    expect(
      orderOutForDelivery({ ...ticked, fulfillments: [f1] }, events(["f1", "at_hub"])),
    ).toBeNull();
    expect(orderOutForDelivery({ fulfillments: [f1] }, none)).toBeNull();
  });
});

describe("refuseEvent", () => {
  const open = { status: "pending" };
  const may = (order: { status: string }, f: object) =>
    [
      { status: "at_hub" as const, note_public: false },
      { status: null, note_public: true },
      { status: null, note_public: false },
    ].map((e) => refuseEvent(order, { id: "f1", created_at: SENT, ...f }, e) === null);

  it("[status, note for the customer, note for staff]", () => {
    expect(may(open, {})).toEqual([false, true, true]);
    expect(may(open, { shipped_at: SENT })).toEqual([true, true, true]);
    expect(may(open, { shipped_at: SENT, metadata: booked("in_transit") })).toEqual([
      false,
      true,
      true,
    ]);
    const test = booked("in_transit", { sandbox: true });
    expect(may(open, { shipped_at: SENT, metadata: test })).toEqual([false, false, true]);
    // A booking cancelled before the parcel left the shop counts no more, a test booking neither.
    for (const sandbox of [false, true]) {
      const f = { id: "f1", created_at: SENT, metadata: booked("cancelled", { sandbox }) };
      expect(may(open, f)).toEqual([false, true, true]);
      expect(refuseEvent(open, f, { status: "at_hub", note_public: false })).toMatch(
        /^Mark the parcel as sent first/,
      );
    }
    expect(may(open, { shipped_at: SENT, delivered_at: AT })).toEqual([false, true, true]);
    expect(may(open, { shipped_at: SENT, canceled_at: AT })).toEqual([false, false, false]);
    expect(may({ status: "canceled" }, { shipped_at: SENT })).toEqual([false, false, false]);
  });
});

it("the id: one per parcel and form", () => {
  expect(eventId("f1", "k")).toMatch(/^shev_[0-9a-f]{64}$/);
  expect(eventId("f1", "k")).toBe(eventId("f1", "k"));
  expect(new Set([eventId("f1", "k"), eventId("f2", "k"), eventId("f1", "l")]).size).toBe(3);
});

it("the statuses are store statuses, and the migration has the model's checks", () => {
  for (const s of STAFF_EVENT_STATUSES) expect(COURIER_STATUSES).toContain(s);
  const dir = join(__dirname, "../../modules/shipping/migrations");
  const sql = readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
  for (const [name, expression] of Object.entries(EVENT_CHECKS)) {
    expect(sql).toContain(`constraint "${name}" check (${expression})`);
  }
});
