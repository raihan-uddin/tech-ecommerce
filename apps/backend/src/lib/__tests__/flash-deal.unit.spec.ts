import {
  dealQuantities,
  isLive,
  isTiered,
  pickLive,
  soldOutPrices,
  type FlashList,
} from "../flash-deal";
import { boundariesBetween, LOOKAHEAD_MS, runWindow } from "../../jobs/flash-deal-boundaries";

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

  it("a list with rules (a customer group) is never a flash deal", () => {
    expect(isLive(list({ rules_count: 1 }), NOW)).toBe(false);
    expect(isLive(list({ rules_count: 0 }), NOW)).toBe(true);
    const group = list({ id: "plist_group", ends_at: at(5), rules_count: 1 });
    expect(pickLive([group, list({ id: "plist_public" })], NOW)?.id).toBe("plist_public");
  });

  it("a price with a rule that is not a plain equals is tiered (its product is not capped)", () => {
    expect(isTiered([])).toBe(false);
    expect(isTiered([{ operator: "eq" }, { operator: null }, {}])).toBe(false);
    expect(isTiered([{ operator: "eq" }, { operator: "gte" }])).toBe(true);
  });

  it("finds the starts and ends inside a window", () => {
    const now = NOW.getTime();
    const lists = [
      { id: "a", starts_at: new Date(now + 30_000), ends_at: new Date(now + 3_600_000) },
      { id: "b", starts_at: new Date(now - 3_600_000), ends_at: new Date(now + LOOKAHEAD_MS) },
      { id: "c", starts_at: new Date(now - 10), ends_at: new Date(now + LOOKAHEAD_MS + 1) },
      { id: "d", starts_at: null, ends_at: null },
    ];
    expect(boundariesBetween(lists, now, now + LOOKAHEAD_MS)).toEqual([
      { id: "a", at: now + 30_000 },
      { id: "b", at: now + LOOKAHEAD_MS },
    ]);
  });

  it("two runs with scheduler jitter leave no gap and count no boundary twice", () => {
    const t0 = NOW.getTime();
    // The second run is 7 s late: a boundary 63 s after the first run would fall between two
    // "next minute" windows.
    const ends = {
      id: "late",
      starts_at: new Date(t0 - 3_600_000),
      ends_at: new Date(t0 + 63_000),
    };
    const first = runWindow(t0, undefined);
    expect(boundariesBetween([ends], first.from, first.to)).toEqual([]);
    const second = runWindow(t0 + 67_000, first.to);
    expect(second.from).toBe(first.to);
    expect(boundariesBetween([ends], second.from, second.to)).toEqual([
      { id: "late", at: t0 + 63_000 },
    ]);
    const third = runWindow(t0 + 120_000, second.to);
    expect(boundariesBetween([ends], third.from, third.to)).toEqual([]);
    // The first run after a restart looks one window back.
    expect(runWindow(t0, undefined)).toEqual({ from: t0 - LOOKAHEAD_MS, to: t0 + LOOKAHEAD_MS });
  });
});

it("kept prices of sold-out products: rows that are not a variant's price are dropped", () => {
  const good = { variant_id: `variant_${"0".repeat(26)}`, amount: 1600.5, currency_code: "bdt" };
  const bad = [
    null,
    "text",
    7,
    [],
    {},
    { amount: 5 },
    { ...good, variant_id: `variant_${"0".repeat(5000)}` },
    { ...good, variant_id: 5 },
    { ...good, amount: "1600" },
    { ...good, amount: null },
    { ...good, amount: NaN },
    { ...good, amount: -5 },
    { variant_id: good.variant_id, amount: 1600 },
    { ...good, currency_code: " " },
    { ...good, currency_code: 5 },
    { ...good, min_quantity: "2" },
    { ...good, max_quantity: {} },
  ];
  const kept = (flash_sold_out: unknown) => soldOutPrices({ flash_sold_out });
  // Above what our own price box takes, but Medusa's form lets it in: it comes back.
  const high = { ...good, amount: 150_000_000 };
  expect(kept({ prod_a: [high] })).toEqual({ prod_a: [high] });
  expect(kept({ prod_a: [null, good, ...bad], prod_b: bad, prod_c: [], prod_d: null })).toEqual({
    prod_a: [good],
  });
  for (const none of [undefined, null, "text", [good]]) expect(kept(none)).toEqual({});
  // Everything our own writers store stays as it is.
  const real = [
    { ...good, min_quantity: null, max_quantity: null },
    { ...good, min_quantity: 5, max_quantity: 9, rules: { region_id: "reg_1" } },
    { ...good, amount: 0 },
    { ...good, amount: 100_000_000 },
  ];
  expect(kept({ prod_a: real })).toEqual({ prod_a: real });
});
