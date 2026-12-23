jest.mock("../couriers", () => ({
  ...jest.requireActual("../couriers"),
  trackingTemplates: async () => ({}),
}));
jest.mock("../email/order-emails", () => ({
  fulfilmentType: async (_c: unknown, o: { pickup?: boolean }) =>
    o.pickup ? "pickup" : "delivery",
}));

import type { MedusaContainer } from "@medusajs/framework/types";
import {
  dhakaToday,
  isCalendarDay,
  milestonesOf,
  trackingView,
  type TrackingOrderRow,
} from "../order-tracking";

// Delivery milestones (issue 789): what customers see, and the status order.

const container = {} as MedusaContainer;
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
