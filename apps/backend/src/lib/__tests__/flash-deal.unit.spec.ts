import { dealQuantities, isLive, pickLive, sumClaimed, type FlashList } from "../flash-deal";
import { LOOKAHEAD_MS, upcomingBoundaries } from "../../jobs/flash-deal-boundaries";

const NOW = new Date("2026-12-10T06:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

const list = (over: Partial<FlashList> = {}): FlashList => ({
  id: "plist_a",
  status: "active",
  type: "sale",
  starts_at: at(-60),
  ends_at: at(60),
  metadata: { flash_deal: true },
  ...over,
});

describe("flash deal rules (issue 1073)", () => {
  it("is live only when marked, active, a sale and inside its dates", () => {
    expect(isLive(list(), NOW)).toBe(true);
    expect(isLive(list({ metadata: null }), NOW)).toBe(false);
    expect(isLive(list({ metadata: { flash_deal: "true" } }), NOW)).toBe(false);
    expect(isLive(list({ status: "draft" }), NOW)).toBe(false);
    expect(isLive(list({ type: "override" }), NOW)).toBe(false);
    expect(isLive(list({ starts_at: at(1) }), NOW)).toBe(false);
  });

  it("ends exactly at ends_at and starts exactly at starts_at", () => {
    expect(isLive(list({ ends_at: NOW.toISOString() }), NOW)).toBe(false);
    expect(isLive(list({ ends_at: at(-1) }), NOW)).toBe(false);
    expect(isLive(list({ starts_at: NOW.toISOString() }), NOW)).toBe(true);
  });

  it("needs both dates: no end means no countdown, no start means nothing to count from", () => {
    expect(isLive(list({ ends_at: null }), NOW)).toBe(false);
    expect(isLive(list({ starts_at: null }), NOW)).toBe(false);
  });

  it("shows the live deal that ends first, then the one that started first, then by id", () => {
    const late = list({ id: "plist_late", ends_at: at(120) });
    const soon = list({ id: "plist_soon", ends_at: at(10) });
    const ended = list({ id: "plist_ended", ends_at: at(-5) });
    expect(pickLive([late, soon, ended], NOW)?.id).toBe("plist_soon");
    expect(
      pickLive([late, list({ id: "plist_older", ends_at: at(120), starts_at: at(-90) })], NOW)?.id,
    ).toBe("plist_older");
    expect(pickLive([list({ id: "plist_b" }), list({ id: "plist_a" })], NOW)?.id).toBe("plist_a");
    expect(pickLive([ended], NOW)).toBeNull();
    expect(pickLive([], NOW)).toBeNull();
  });

  it("reads only whole quantities from 1; anything else means no quantity", () => {
    expect(
      dealQuantities({
        flash_quantities: {
          prod_1: 100,
          prod_2: 0,
          prod_3: -4,
          prod_4: 2.5,
          prod_5: "9",
          prod_6: null,
        },
      }),
    ).toEqual({ prod_1: 100 });
    expect(dealQuantities({ flash_quantities: [5] })).toEqual({});
    expect(dealQuantities(null)).toEqual({});
  });

  it("counts ordered units per deal product and skips cancelled orders", () => {
    const orders = [
      {
        status: "pending",
        items: [
          { product_id: "prod_1", quantity: 2 },
          { product_id: "prod_9", quantity: 7 },
        ],
      },
      {
        status: "completed",
        items: [
          { product_id: "prod_1", quantity: 3 },
          { product_id: "prod_2", quantity: 1 },
        ],
      },
      { status: "canceled", items: [{ product_id: "prod_1", quantity: 50 }] },
      {
        status: "pending",
        canceled_at: "2026-12-10T05:00:00Z",
        items: [{ product_id: "prod_2", quantity: 50 }],
      },
      { status: "pending", items: null },
    ];
    expect(sumClaimed(orders, new Set(["prod_1", "prod_2", "prod_3"]))).toEqual({
      prod_1: 5,
      prod_2: 1,
    });
  });

  it("finds the starts and ends that fall in the next minute", () => {
    const now = NOW.getTime();
    const lists = [
      { id: "a", starts_at: new Date(now + 30_000), ends_at: new Date(now + 3_600_000) },
      { id: "b", starts_at: new Date(now - 3_600_000), ends_at: new Date(now + LOOKAHEAD_MS) },
      { id: "c", starts_at: new Date(now - 10), ends_at: new Date(now + LOOKAHEAD_MS + 1) },
      { id: "d", starts_at: null, ends_at: null },
    ];
    expect(upcomingBoundaries(lists, now)).toEqual([
      { id: "a", at: now + 30_000 },
      { id: "b", at: now + LOOKAHEAD_MS },
    ]);
  });
});
