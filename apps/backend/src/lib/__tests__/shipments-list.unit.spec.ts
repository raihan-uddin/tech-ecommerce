import type { CourierStatus } from "../courier-api/provider";
import type { CurrentEvents } from "../parcel-status";
import {
  codToCollect,
  groupCounts,
  isCounted,
  matchesCourier,
  toShipment,
  type ShipmentOrder,
} from "../shipments-list";

const AT = "2026-12-20T05:00:00.000Z";
const LATER = "2026-12-21T05:00:00.000Z";
type Parcel = NonNullable<ShipmentOrder["fulfillments"]>[number];

/** An unpaid COD order of 5,000 taka with one parcel. */
function parcel(
  f: Partial<Parcel> = {},
  order: Partial<ShipmentOrder> = {},
  events: CurrentEvents = new Map(),
) {
  const one = { id: "ful_1", created_at: AT, ...f };
  const all: ShipmentOrder = {
    id: "order_1",
    display_id: 7,
    shipping_address: { first_name: "Test", last_name: null, city: "Dhaka", phone: "01700000000" },
    fulfillments: [one],
    summary: { pending_difference: 5000 },
    payment_collections: [{ payments: [{ amount: 5000, provider_id: "pp_system_default" }] }],
    ...order,
  };
  return toShipment(all, one, {}, events);
}
const booked = (status: CourierStatus, raw: string | null = null, more = {}) =>
  parcel({
    shipped_at: AT,
    metadata: {
      courier: "Pathao",
      cod_amount: 5000,
      courier_booking: {
        courier: "pathao",
        consignment_id: "DX1",
        tracking_number: "DX1",
        status,
        raw_status: raw,
        booked_at: AT,
        status_at: LATER,
        ...more,
      },
    },
  });
const byHand = (f: Partial<Parcel> = {}, order: Partial<ShipmentOrder> = {}) =>
  parcel(
    {
      shipped_at: AT,
      metadata: { courier: "Sundarban Courier", cod_amount: 5000 },
      labels: [{ tracking_number: "SB-1", tracking_url: "https://courier.example/SB-1" }],
      ...f,
    },
    order,
  );

describe("shipment rows (#492)", () => {
  it("a packed parcel with no courier waits and can be booked", () => {
    expect(parcel()).toMatchObject({
      group: "waiting",
      status: null,
      courier: null,
      bookable: true,
      by_hand: false,
      cod_amount: 5000,
      parcel: { n: 1, count: 1 },
      customer: "Test",
      area: "Dhaka",
    });
  });

  it("a parcel sent by hand is on the way until staff mark it delivered", () => {
    const row = byHand();
    expect(row).toMatchObject({
      group: "on_the_way",
      status: "handed_to_courier",
      by_hand: true,
      bookable: false,
      courier: "Sundarban Courier",
      tracking_number: "SB-1",
      tracking_url: "https://courier.example/SB-1",
      raw_status: null,
    });
    const out = { metadata: { tracking: { out_for_delivery_at: AT } } };
    expect(byHand({}, out)).toMatchObject({ group: "on_the_way", status: "out_for_delivery" });
    expect(byHand({ delivered_at: LATER })).toMatchObject({
      group: "delivered",
      updated_at: LATER,
    });
  });

  it.each([
    ["packed", null, "booked"],
    ["handed_to_courier", null, "on_the_way"],
    ["in_transit", null, "on_the_way"],
    ["at_hub", null, "on_the_way"],
    ["out_for_delivery", null, "on_the_way"],
    ["failed_attempt", "Delivery Failed", "failed"],
    ["failed_attempt", "On_Hold", "on_hold"],
    ["failed_attempt", "hold", "on_hold"],
    ["returning", null, "returning"],
    ["returned", null, "returning"],
    ["cancelled", null, "returning"],
    ["delivered", null, "delivered"],
  ] as const)("booked by API, courier status %s (%s) → %s", (status, raw, group) => {
    expect(booked(status, raw)).toMatchObject({
      group,
      status,
      raw_status: raw,
      by_hand: false,
      courier: "Pathao",
      updated_at: LATER,
    });
  });

  it("a cancelled booking is told apart from a parcel the courier had (issue 581)", () => {
    const cancelled = (more = {}) => booked("cancelled", "created", more).booking_cancelled;
    expect(cancelled({ cancelled_from: "packed" })).toBe(true);
    expect(cancelled()).toBe(true); // the status before it is not known
    expect(cancelled({ cancelled_from: "in_transit" })).toBe(false);
    expect(booked("returned").booking_cancelled).toBe(false);
    // Staff put it back in the stock after the cancel; "lost" says that it did leave.
    const closed = (result: string) =>
      parcel({
        shipped_at: AT,
        canceled_at: LATER,
        metadata: {
          courier_booking: {
            courier: "pathao",
            consignment_id: "DX1",
            status: "cancelled",
            cancelled_from: "packed",
            status_at: LATER,
          },
          not_arrived: { result, at: LATER },
        },
      });
    expect(closed("came_back")).toMatchObject({ group: "returning", booking_cancelled: true });
    expect(closed("lost").booking_cancelled).toBe(false);
    expect([booked("cancelled"), closed("lost"), parcel(), byHand()].map(isCounted)).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it("own delivery is on the way, and its cash is not the couriers'", () => {
    const own = (cod_amount: number, more = {}) =>
      byHand({ metadata: { courier: "own_delivery", cod_amount }, labels: [], ...more });
    expect(own(5000)).toMatchObject({
      group: "on_the_way",
      own_delivery: true,
      bookable: false,
      courier: "Own delivery",
      tracking_number: null,
      cod_amount: 5000,
    });
    expect(own(5000).carried_by).toBeNull();
    const metadata = { courier: "own_delivery", carried_by: "Test Rider" };
    expect(byHand({ metadata }).carried_by).toBe("Test Rider");
    expect(byHand()).toMatchObject({ own_delivery: false, carried_by: null });
    expect(booked("in_transit").own_delivery).toBe(false);
    expect(matchesCourier(own(5000), "own_delivery")).toBe(true);
    expect(matchesCourier(own(5000), "none")).toBe(false);
    const rows = [byHand(), own(5000), own(4000), own(5000, { delivered_at: LATER })];
    expect(codToCollect(rows)).toEqual({
      total: 5000,
      unsure: 0,
      tests: 0,
      own: { total: 5000, unsure: 1 }, // 4,000: the order's money changed on the way
    });
  });

  it("own delivery after a booking that was cancelled at the courier: the booking is not used", () => {
    const courier_booking = {
      courier: "pathao",
      consignment_id: "DX1",
      tracking_number: "DX1",
      status: "cancelled",
      raw_status: "Cancelled",
      booked_at: AT,
      status_at: LATER,
    };
    const row = byHand({
      metadata: { courier: "own_delivery", cod_amount: 5000, courier_booking },
      labels: [],
    });
    expect(row).toMatchObject({
      group: "on_the_way",
      own_delivery: true,
      courier: "Own delivery",
      tracking_number: null,
      raw_status: null,
      cod_amount: 5000,
      updated_at: AT,
    });
    expect(codToCollect([row])).toMatchObject({ total: 0, own: { total: 5000, unsure: 0 } });
  });

  it.each([
    ["a real booking", {}],
    ["a test booking", { sandbox: true }],
  ])(
    "sent by hand after %s that was cancelled: the courier it left with (issue 1925)",
    (_n, more) => {
      const courier_booking = {
        courier: "pathao",
        consignment_id: "DX1",
        tracking_number: "DX1",
        status: "cancelled",
        raw_status: "Cancelled",
        booked_at: AT,
        status_at: AT,
        ...more,
      };
      const metadata = { courier: "Sundarban Courier", cod_amount: 5000, courier_booking };
      const row = byHand({ shipped_at: LATER, metadata });
      expect(row).toMatchObject({
        group: "on_the_way",
        status: "handed_to_courier",
        raw_status: null,
        courier: "Sundarban Courier",
        tracking_number: "SB-1",
        by_hand: true,
        sandbox: false,
        cod_amount: 5000,
      });
      // Cancelled only after it left: it still counts.
      const after = { ...metadata, courier_booking: { ...courier_booking, status_at: LATER } };
      expect(byHand({ shipped_at: AT, metadata: after })).toMatchObject({
        group: "returning",
        courier: "Pathao",
      });
    },
  );

  it.each([
    ["at_hub", "on_the_way"],
    ["out_for_delivery", "on_the_way"],
    ["failed_attempt", "failed"],
  ] as const)("the status staff entered for a parcel sent by hand: %s → %s", (status, group) => {
    const events: CurrentEvents = new Map([["ful_1", { status, happened_at: LATER }]]);
    const metadata = { courier: "Sundarban Courier", cod_amount: 5000 };
    expect(parcel({ shipped_at: AT, metadata }, {}, events)).toMatchObject({
      group,
      status,
      updated_at: LATER,
    });
  });

  it("a delivered parcel shows the cash that is not recorded yet", () => {
    expect(byHand({ delivered_at: LATER }).cod_amount).toBe(5000);
    const paid = [{ amount: 5000, provider_id: "pp_system_default", captured_at: LATER }];
    const recorded = {
      summary: { pending_difference: 0 },
      payment_collections: [{ payments: paid }],
    };
    expect(byHand({ delivered_at: LATER }, recorded).cod_amount).toBe(0);
  });

  it("booked, cancelled and booked again without an answer: the courier may have it", () => {
    const cancelled = {
      cod_amount: 5000,
      courier_booking: {
        courier: "pathao",
        consignment_id: "C1",
        tracking_number: "T1",
        raw_status: "Cancelled",
        status: "cancelled",
      },
    };
    const pending = { courier: "pathao", reference: "7", at: AT };
    const again = { ...cancelled, courier_booking_pending: pending };
    expect(parcel({ metadata: again })).toMatchObject({
      group: "waiting",
      status: null,
      raw_status: null,
      tracking_number: null,
      booking_unclear: true,
      bookable: true,
    });
    // Without a new booking it waits in the shop, as never booked.
    expect(parcel({ metadata: cancelled })).toMatchObject({
      group: "waiting",
      booking_unclear: false,
      bookable: true,
      cod_amount: 5000,
    });
  });

  it("a booking with no clear answer still waits and says so", () => {
    const pending = { courier: "pathao", reference: "7", at: AT };
    expect(parcel({ metadata: { courier_booking_pending: pending } })).toMatchObject({
      group: "waiting",
      booking_unclear: true,
      bookable: true,
    });
  });

  it("counts every group; the cash is what the couriers have out, test bookings left out", () => {
    const rows = [
      parcel(), // still in the shop
      byHand(),
      booked("in_transit"),
      booked("delivered"),
      booked("returning"),
      booked("packed", null, { sandbox: true }),
      byHand({ metadata: { cod_amount: 4000 } }), // the order's money changed on the way
    ];
    expect(groupCounts(rows)).toEqual({
      all: 7,
      waiting: 1,
      booked: 1,
      on_the_way: 3,
      on_hold: 0,
      failed: 0,
      returning: 1,
      delivered: 1,
    });
    const own = { total: 0, unsure: 0 };
    expect(codToCollect(rows)).toEqual({ total: 10000, unsure: 1, tests: 1, own });
  });

  it("filters by courier code or name, and by no courier yet", () => {
    expect(matchesCourier(booked("packed"), "pathao")).toBe(true);
    expect(matchesCourier(booked("packed"), "Pathao")).toBe(true);
    expect(matchesCourier(byHand(), "pathao")).toBe(false);
    expect(matchesCourier(parcel(), "none")).toBe(true);
    expect(matchesCourier(byHand(), "none")).toBe(false);
    expect(matchesCourier(byHand(), undefined)).toBe(true);
  });
});
