import { courierPerformance } from "../courier-performance";
import { lastDays } from "../order-queue";
import type { ShipmentRow } from "../shipments-list";

const SENT = "2026-12-20T05:00:00.000Z";
const after = (days: number) => new Date(Date.parse(SENT) + days * 86_400_000).toISOString();
let n = 0;
const row = (more: Partial<ShipmentRow>): ShipmentRow => ({
  id: `ful_${++n}`,
  order_id: `order_${n}`,
  display_id: n,
  parcel: { n: 1, count: 1 },
  packed_at: SENT,
  sent_at: SENT,
  delivered_at: null,
  updated_at: SENT,
  customer: null,
  phone: null,
  area: null,
  courier: "Pathao",
  tracking_number: null,
  tracking_url: null,
  group: "on_the_way",
  status: "handed_to_courier",
  raw_status: null,
  by_hand: true,
  by_api: false,
  own_delivery: false,
  carried_by: null,
  sandbox: false,
  booking_unclear: false,
  booking_cancelled: false,
  not_arrived: null,
  bookable: false,
  cod_amount: 0,
  ...more,
});
const delivered = (days: number, more: Partial<ShipmentRow> = {}) =>
  row({ group: "delivered", status: "delivered", delivered_at: after(days), ...more });

describe("courier performance (issue 581)", () => {
  it("every parcel is open, delivered or returned, and only in one of them", () => {
    const again = delivered(3); // delivered after a failed attempt
    const cancelled = { group: "returning", status: "cancelled", by_api: true } as const;
    const figures = courierPerformance(
      [
        delivered(1),
        again,
        row({}),
        row({ group: "booked", status: "packed", by_hand: false, by_api: true }),
        row({ group: "on_hold", status: "failed_attempt" }),
        row({ group: "failed", status: "failed_attempt", by_hand: false, by_api: true }),
        row({ group: "returning", status: "returning" }),
        row({ group: "returning", not_arrived: "came_back" }),
        row({ group: "returning", not_arrived: "lost" }),
        // Not counted: packed again and still here, a test, and bookings nobody picked up.
        row({ group: "waiting", status: null, sent_at: null }),
        delivered(1, { sandbox: true }),
        row({ ...cancelled, booking_cancelled: true }),
        row({ ...cancelled, booking_cancelled: true, courier: "RedX" }),
        row({ ...cancelled, booking_cancelled: true, sandbox: true }),
      ],
      new Set([again.id]),
    );
    expect(figures.couriers).toEqual([
      {
        courier: "Pathao",
        parcels: 9,
        open: 4,
        booked: 1,
        delivered: 2,
        returned: 3,
        lost: 1,
        failed: 2,
        by_api: 2,
        days: 2,
        timed: 2,
      },
    ]);
    expect(figures).toMatchObject({ tests: 2, cancelled: 2 });
  });

  it("the days are the mean of the parcels whose times are known", () => {
    const { couriers } = courierPerformance(
      [
        delivered(1),
        delivered(1.5),
        delivered(0.4, { courier: "Own delivery", own_delivery: true }),
        delivered(5, { sent_at: null }), // never marked as sent
        delivered(-1), // marked as sent after the delivery
      ],
      new Set(),
    );
    expect(couriers).toMatchObject([
      { courier: "Pathao", delivered: 4, days: 1.3, timed: 2 },
      { courier: "Own delivery", delivered: 1, days: 0.4, timed: 1 },
    ]);
  });

  it("most parcels first, then by name; a parcel sent without a courier's name has its own line", () => {
    const { couriers } = courierPerformance(
      [row({ courier: "RedX" }), row({ courier: null }), row({}), row({}), row({ courier: "A" })],
      new Set(),
    );
    expect(couriers.map((c) => [c.courier, c.parcels, c.days])).toEqual([
      ["Pathao", 2, null],
      [null, 1, null],
      ["A", 1, null],
      ["RedX", 1, null],
    ]);
  });

  it("the last 30 days end today in Dhaka", () => {
    // 20:00 in London is the next day in Dhaka.
    expect(lastDays(30, new Date("2027-01-01T20:00:00Z"))).toEqual({
      from: "2026-12-04",
      to: "2027-01-02",
    });
  });
});
