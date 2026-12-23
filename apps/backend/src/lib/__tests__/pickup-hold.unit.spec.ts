import { holdBlock, nextHoldSince, type HoldRow } from "../pickup-hold";

const NOW = new Date("2026-12-24T06:00:00.000Z");
const HOUR = 60 * 60 * 1000;
/** Orders placed before this have passed a 24-hour hold. */
const cutoff = new Date(NOW.getTime() - 24 * HOUR);
const pickup = new Set(["so_pickup"]);

const order = (over: Partial<HoldRow> = {}): HoldRow => ({
  id: "order_1",
  status: "pending",
  is_draft_order: false,
  created_at: new Date(NOW.getTime() - 25 * HOUR),
  shipping_methods: [{ shipping_option_id: "so_pickup" }],
  fulfillments: [],
  payment_collections: [{ payments: [{ provider_id: "pp_showroom_default" }] }],
  ...over,
});

describe("pickup hold (issue 524)", () => {
  it("an unpaid pay-at-showroom pickup order past the hold time expires", () => {
    expect(holdBlock(order(), pickup, cutoff)).toBeNull();
    // "Ready for pickup" does not stop the clock, and a cancelled fulfilment does not count.
    expect(
      holdBlock(order({ fulfillments: [{ canceled_at: "2026-12-23" }] }), pickup, cutoff),
    ).toBeNull();
  });

  it("is still held until the hold time has passed", () => {
    const placed = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * HOUR);
    expect(holdBlock(order({ created_at: placed(23) }), pickup, cutoff)).toBe("held");
    expect(holdBlock(order({ created_at: placed(24) }), pickup, cutoff)).toBe("held");
    expect(holdBlock(order({ created_at: placed(24.01) }), pickup, cutoff)).toBeNull();
  });

  it("never a paid order, fully or in part", () => {
    const paid = (payment: object) =>
      order({
        payment_collections: [{ payments: [{ provider_id: "pp_showroom_default", ...payment }] }],
      });
    expect(holdBlock(paid({ captured_at: "2026-12-23" }), pickup, cutoff)).toBe("paid");
    expect(holdBlock(paid({ captures: [{ id: "capt_1" }] }), pickup, cutoff)).toBe("paid");
  });

  it("never a packed, closed or draft order", () => {
    expect(holdBlock(order({ fulfillments: [{ canceled_at: null }] }), pickup, cutoff)).toBe(
      "fulfilled",
    );
    for (const status of ["canceled", "completed", "archived"]) {
      expect(holdBlock(order({ status }), pickup, cutoff)).toBe("closed");
    }
    expect(holdBlock(order({ is_draft_order: true }), pickup, cutoff)).toBe("closed");
  });

  it("never an order that is not pay-at-showroom with store pickup", () => {
    const paidBy = (...providers: string[]) =>
      order({
        payment_collections: [{ payments: providers.map((provider_id) => ({ provider_id })) }],
      });
    expect(holdBlock(paidBy("pp_system_default"), pickup, cutoff)).toBe("not_showroom");
    expect(holdBlock(paidBy("pp_showroom_default", "pp_bkash_bkash"), pickup, cutoff)).toBe(
      "not_showroom",
    );
    expect(holdBlock(paidBy(), pickup, cutoff)).toBe("not_showroom");
    expect(holdBlock(order({ shipping_methods: [] }), pickup, cutoff)).toBe("not_pickup");
    expect(
      holdBlock(
        order({
          shipping_methods: [
            { shipping_option_id: "so_pickup" },
            { shipping_option_id: "so_dhaka" },
          ],
        }),
        pickup,
        cutoff,
      ),
    ).toBe("not_pickup");
  });

  it("the switch-on time: set when the hold goes on, kept while it stays on, gone when off", () => {
    const now = new Date("2026-12-24T06:00:00.000Z");
    const on = { pickup_hold_hours: 24, pickup_hold_since: "2026-12-01T00:00:00.000Z" };
    expect(nextHoldSince(null, 24, now)).toBe(now.toISOString());
    expect(nextHoldSince({ pickup_hold_hours: null }, 24, now)).toBe(now.toISOString());
    expect(nextHoldSince(on, 48, now)).toBe(on.pickup_hold_since);
    expect(nextHoldSince(on, null, now)).toBeUndefined();
    expect(nextHoldSince(on, undefined, now)).toBeUndefined();
    // A hold saved without a switch-on time gets one.
    expect(nextHoldSince({ pickup_hold_hours: 24 }, 24, now)).toBe(now.toISOString());
  });
});
