jest.mock("../couriers", () => ({
  ...jest.requireActual("../couriers"),
  trackingTemplates: async () => ({}),
}));
jest.mock("../email/order-emails", () => ({
  fulfilmentType: async (_c: unknown, o: { pickup?: boolean }) =>
    o.pickup ? "pickup" : "delivery",
}));

import type { MedusaContainer } from "@medusajs/framework/types";
import { trackingNumberError } from "../../admin/lib/orders";
import {
  dhakaToday,
  isCalendarDay,
  lookupInput,
  milestonesOf,
  TRACKING_NUMBER,
  trackingSpellings,
  trackingView,
  type TrackingOrderRow,
} from "../order-tracking";

// Delivery milestones (issue 789): what customers see, and the status order.

/** Rows of `shipment_event` (issue 483), oldest first. */
let rows: Record<string, unknown>[] = [];
afterEach(() => {
  rows = [];
});
const container = {
  resolve: () => ({
    listShipmentEvents: async () => rows,
    currentEvents: async () => rows.filter((e) => e.status).slice(-1),
  }),
} as unknown as MedusaContainer;
const T = "2026-12-22T04:00:00.000Z";
const order = (over: Partial<TrackingOrderRow> & { pickup?: boolean } = {}) =>
  ({
    id: "o1",
    display_id: 7,
    status: "pending",
    metadata: null,
    fulfillments: [],
    ...over,
  }) as TrackingOrderRow;
const shipped = { id: "f1", shipped_at: T, delivered_at: null, canceled_at: null, labels: [] };

describe("milestonesOf", () => {
  it("an order without milestones (every older order) reads all three as null", () => {
    expect(milestonesOf(null)).toEqual({ packed_at: null, out_for_delivery_at: null, eta: null });
    expect(milestonesOf({ cod_call: [] })).toEqual({
      packed_at: null,
      out_for_delivery_at: null,
      eta: null,
    });
  });
  it("times and a real day; anything malformed is not set; staff ids are not read", () => {
    expect(
      milestonesOf({
        tracking: {
          packed_at: T,
          packed_by: "user_1",
          out_for_delivery_at: "soon",
          eta: "2026-12-24",
        },
      }),
    ).toEqual({ packed_at: T, out_for_delivery_at: null, eta: "2026-12-24" });
    expect(milestonesOf({ tracking: { eta: "2026-02-30" } }).eta).toBeNull();
    expect(milestonesOf({ tracking: "x" }).packed_at).toBeNull();
  });
});

describe("isCalendarDay / dhakaToday", () => {
  it("only real YYYY-MM-DD days", () => {
    expect(isCalendarDay("2028-02-29")).toBe(true);
    for (const v of ["2026-02-30", "2026-1-01", "24/12/2026", "", null, 20261224]) {
      expect(isCalendarDay(v)).toBe(false);
    }
  });
  it("today in Dhaka (UTC+6)", () => {
    expect(dhakaToday(new Date("2026-12-21T17:59:00Z"))).toBe("2026-12-21");
    expect(dhakaToday(new Date("2026-12-21T18:00:00Z"))).toBe("2026-12-22");
  });
});

describe("trackingView status (issue 789 order)", () => {
  const status = async (o: TrackingOrderRow) => (await trackingView(container, o)).status;
  const milestones = (m: object) => ({ metadata: { tracking: m } });

  it("an older order reads as before, with the milestones null", async () => {
    const view = await trackingView(container, order());
    expect(view).toEqual({
      display_id: 7,
      status: "placed",
      fulfilment: "delivery",
      delivered_at: null,
      shipments: [],
      packed_at: null,
      out_for_delivery_at: null,
      eta: null,
      parcel_did_not_arrive: false,
      can_cancel: true,
    });
    expect(await status(order({ fulfillments: [shipped] }))).toBe("shipped");
    expect((await trackingView(container, order({ fulfillments: [shipped] }))).can_cancel).toBe(
      false,
    );
  });

  it("canceled → delivered → out_for_delivery → shipped → packed → ready_for_pickup → placed", async () => {
    const all = { packed_at: T, out_for_delivery_at: T };
    expect(await status(order({ status: "canceled", ...milestones(all) }))).toBe("canceled");
    expect(
      await status(order({ fulfillments: [{ ...shipped, delivered_at: T }], ...milestones(all) })),
    ).toBe("delivered");
    expect(await status(order({ fulfillments: [shipped], ...milestones(all) }))).toBe(
      "out_for_delivery",
    );
    expect(await status(order({ fulfillments: [shipped], ...milestones({ packed_at: T }) }))).toBe(
      "shipped",
    );
    expect(await status(order(milestones({ packed_at: T })))).toBe("packed");
    expect(
      await status(order({ pickup: true, metadata: { pickup_ready: { at: T } } } as never)),
    ).toBe("ready_for_pickup");
    expect(await status(order({ ...milestones({ eta: "2026-12-24" }) }))).toBe("placed");
  });
});

describe("what staff entered about a parcel (issue 483)", () => {
  const event = (over: object) => ({
    id: "shev_1",
    fulfillment_id: "f1",
    status: null,
    branch: null,
    note: null,
    note_public: false,
    happened_at: new Date(T),
    created_by: "user_1",
    ...over,
  });
  const LATER = "2026-12-22T09:00:00.000Z";

  it("status, time, branch and the notes meant for the customer; nothing of an internal note", async () => {
    rows = [
      event({ status: "at_hub", branch: "Sylhet", note: "secret one" }),
      event({ note: "secret two" }),
      event({ note: "Call us", note_public: true }),
      event({ status: "out_for_delivery", happened_at: new Date(LATER) }),
    ];
    const view = await trackingView(container, order({ fulfillments: [shipped] }));
    expect(view.shipments[0]!.events).toEqual([
      { status: "at_hub", at: T, branch: "Sylhet", note: null },
      { status: null, at: T, branch: null, note: "Call us" },
      { status: "out_for_delivery", at: LATER, branch: null, note: null },
    ]);
    expect(view).toMatchObject({ status: "out_for_delivery", out_for_delivery_at: LATER });
    expect(JSON.stringify(view)).not.toMatch(/secret|user_1|shev_/);
  });

  it("a failed attempt ends 'out for delivery'; a delivered order keeps the step's time", async () => {
    rows = [
      event({ status: "out_for_delivery" }),
      event({ status: "failed_attempt", happened_at: new Date(LATER) }),
    ];
    expect(await trackingView(container, order({ fulfillments: [shipped] }))).toMatchObject({
      status: "shipped",
      out_for_delivery_at: null,
    });
    expect(
      await trackingView(
        container,
        order({ fulfillments: [{ ...shipped, delivered_at: "2026-12-23T04:00:00.000Z" }] }),
      ),
    ).toMatchObject({ status: "delivered", out_for_delivery_at: T });
  });
});

describe("courier status on a shipment (issue 505)", () => {
  const shipment = async (metadata: Record<string, unknown> | null) =>
    (await trackingView(container, order({ fulfillments: [{ ...shipped, metadata }] })))
      .shipments[0]!;

  it("a parcel booked by hand has none", async () => {
    expect(await shipment(null)).toMatchObject({ courier_status: null, courier_status_at: null });
    expect(await shipment({ courier: "pathao" })).toMatchObject({ courier_status: null });
  });

  it("a parcel booked by API shows the status and its time, nothing else of the booking", async () => {
    const view = await shipment({
      courier: "pathao",
      courier_booking: {
        courier: "pathao",
        consignment_id: "CONSIGN-1",
        tracking_number: "PA1",
        status: "at_hub",
        raw_status: "Reached sorting hub",
        booked_at: T,
        status_at: T,
      },
    });
    expect(view).toEqual({
      courier: "Pathao",
      tracking_number: null,
      tracking_url: null,
      own_delivery: false,
      shipped_at: T,
      delivered_at: null,
      courier_status: "at_hub",
      courier_status_at: T,
      events: [],
    });
  });

  it("an unknown status or a malformed booking reads as none", async () => {
    for (const courier_booking of [{ status: "lost", status_at: T }, "x", null, []]) {
      expect(await shipment({ courier_booking })).toMatchObject({
        courier_status: null,
        courier_status_at: null,
      });
    }
    expect(
      await shipment({ courier_booking: { status: "delivered", status_at: "soon" } }),
    ).toMatchObject({ courier_status: "delivered", courier_status_at: null });
  });
});

describe("lookupInput tracking number (issue 505)", () => {
  it("trimmed, used only without an order number, 6 to 64 characters", () => {
    expect(lookupInput({ tracking_number: " PA1234 ", phone: "01700000000" })).toEqual({
      displayId: null,
      trackingNumber: "PA1234",
      phone: "01700000000",
    });
    expect(lookupInput({ display_id: "#12", tracking_number: "PA1234" }).trackingNumber).toBeNull();
    expect(lookupInput({ display_id: "abc", tracking_number: "PA1234" }).trackingNumber).toBe(
      "PA1234",
    );
    expect(lookupInput({ tracking_number: "x".repeat(64) }).trackingNumber).toHaveLength(64);
    // Issue 1619: placeholders staff may have typed ("-", "NA") cannot be looked up.
    for (const tracking_number of ["-", "NA", "PA123", "  PA123  "]) {
      expect(lookupInput({ tracking_number }).trackingNumber).toBeNull();
    }
    for (const tracking_number of ["", "   ", "x".repeat(65), 123, null]) {
      expect(lookupInput({ tracking_number }).trackingNumber).toBeNull();
    }
    // The couriers' own formats: Pathao, Steadfast, RedX, eCourier (their API connectors).
    for (const n of ["DT010126TESTAB", "15BAEB8A", "20A312THJDJ8", "ECR1030102170392"]) {
      expect(lookupInput({ tracking_number: n }).trackingNumber).toBe(n);
    }
    // Printable ASCII without spaces only (issue 1710).
    expect(lookupInput({ tracking_number: "DH-12/34_a~!" }).trackingNumber).toBe("DH-12/34_a~!");
    for (const inside of ["\u0000", " ", "\n", "\u007f", "\u200b", "é", "১"]) {
      expect(lookupInput({ tracking_number: `PA12${inside}34` }).trackingNumber).toBeNull();
    }
  });

  it("the admin form accepts exactly what the server saves and the lookup finds", () => {
    const typed = [
      ...Array.from({ length: 0x250 }, (_, code) => `PA12${String.fromCharCode(code)}34`),
      ...Array.from({ length: 70 }, (_, length) => "x".repeat(length + 1)),
      "\u200bPA1234",
      "পিএ১২৩৪",
    ];
    for (const number of typed) {
      expect([number, trackingNumberError(number) === null]).toEqual([
        number,
        TRACKING_NUMBER.test(number),
      ]);
    }
  });

  it("other letter case: as typed, capitals and small letters, each once", () => {
    expect(trackingSpellings("Dt01")).toEqual(["Dt01", "DT01", "dt01"]);
    expect(trackingSpellings("DT01")).toEqual(["DT01", "dt01"]);
    expect(trackingSpellings("123456")).toEqual(["123456"]);
  });
});

describe("a parcel that came back or is lost (issue 1965)", () => {
  const back = { ...shipped, created_at: T, canceled_at: T };
  const later = "2026-12-23T04:00:00.000Z";
  const view = async (over: Partial<TrackingOrderRow>) => {
    const { status, shipments, parcel_did_not_arrive, can_cancel } = await trackingView(
      container,
      order(over),
    );
    return { status, shipments: shipments.length, parcel_did_not_arrive, can_cancel };
  };
  it("is not on the way, until the order is packed again or cancelled", async () => {
    expect(await view({ fulfillments: [back] })).toEqual({
      status: "placed",
      shipments: 0,
      parcel_did_not_arrive: true,
      // Staff decide what happens next, not the customer.
      can_cancel: false,
    });
    const packed = { ...shipped, id: "f2", created_at: later, shipped_at: null };
    expect(await view({ fulfillments: [packed, back] })).toMatchObject({
      parcel_did_not_arrive: false,
    });
    expect(await view({ fulfillments: [back], status: "canceled" })).toMatchObject({
      parcel_did_not_arrive: false,
    });
  });
  it("a packed parcel that was cancelled before it left says nothing", async () => {
    const undone = { ...back, shipped_at: null };
    expect(await view({ fulfillments: [undone] })).toMatchObject({
      status: "placed",
      parcel_did_not_arrive: false,
    });
  });
});
