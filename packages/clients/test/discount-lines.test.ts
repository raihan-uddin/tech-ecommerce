import { describe, expect, it } from "vitest";
import { discountLines, type DiscountSource } from "../src/discount-lines.ts";

const auto = (code: string) => ({ code, is_automatic: true });
const typed = (code: string) => ({ code, is_automatic: false });
const line = (amounts: Record<string, unknown>) => ({
  adjustments: Object.entries(amounts).map(([code, amount]) => ({ code, amount })),
});
/** Products of ৳5,000 and delivery of ৳60. */
const of = (discount: number, source: Partial<DiscountSource>) =>
  discountLines({ lines: [], discount, others: [5000, 60], total: 5060 - discount, ...source });

describe("the discount lines (issue 2045)", () => {
  it("a coupon only: its line has the whole discount", () => {
    expect(of(500, { lines: [line({ SAVE500: 500 })], promotions: [typed("SAVE500")] })).toEqual([
      { code: "SAVE500", amount: 500 },
    ]);
  });

  it("an automatic promotion only, and two of them: one line without a code", () => {
    expect(of(500, { lines: [line({ A: 500 })], promotions: [auto("A")] })).toEqual([
      { code: null, amount: 500 },
    ]);
    const two = { lines: [line({ A: 500, B: 200 })], promotions: [auto("A"), auto("B")] };
    expect(of(700, two)).toEqual([{ code: null, amount: 700 }]);
  });

  it("both, over all lines: each has what it gave", () => {
    const lines = [
      line({ AUTO10: 450, SAVE500: "300" }),
      line({ SAVE500: 200 }),
      { adjustments: null },
    ];
    expect(of(950, { lines, promotions: [auto("AUTO10"), typed("SAVE500")] })).toEqual([
      { code: null, amount: 450 },
      { code: "SAVE500", amount: 500 },
    ]);
  });

  it("a coupon on delivery takes nothing off the products: no line for it", () => {
    const promotions = [auto("AUTO10"), typed("FREESHIP")];
    expect(of(450, { lines: [line({ AUTO10: 450 })], promotions })).toEqual([
      { code: null, amount: 450 },
    ]);
    expect(of(0, { promotions: [typed("FREESHIP")] })).toEqual([]);
  });

  it("no amounts per promotion: the coupon's when it is alone, else nobody's", () => {
    expect(of(500, { promotions: [typed("SAVE500")] })).toEqual([{ code: "SAVE500", amount: 500 }]);
    expect(of(950, { promotions: [auto("AUTO10"), typed("SAVE500")] })).toEqual([
      { code: null, amount: 950 },
    ]);
    expect(of(500, { lines: [{ adjustments: [{ amount: 500 }] }], promotions: null })).toEqual([
      { code: null, amount: 500 },
    ]);
  });

  it("amounts per promotion before VAT, or in thirds: the shares of the real discount", () => {
    const third = line({ SAVE500: 500 / 3 });
    expect(of(500, { lines: [third, third, third], promotions: [typed("SAVE500")] })).toEqual([
      { code: "SAVE500", amount: 500 },
    ]);
    const lines = [line({ AUTO10: 400, SAVE500: 400 })];
    expect(of(920, { lines, promotions: [auto("AUTO10"), typed("SAVE500")] })).toEqual([
      { code: null, amount: 460 },
      { code: "SAVE500", amount: 460 },
    ]);
  });
});

describe("the lines as shown add up to the total as shown (issue 2046)", () => {
  it("an older order with paisa", () => {
    // 500 - 62.50 + 60 = 497.50, shown as 500 - 62 + 60 = 498
    const one = { lines: [line({ P: 62.5 })], promotions: [typed("P")], others: [500, 60] };
    expect(of(62.5, { ...one, total: 497.5 })).toEqual([{ code: "P", amount: 62 }]);
    // 999 - 199.40 + 60 = 859.60, shown as 999 - 99 - 100 + 60 = 860
    const both = {
      lines: [line({ A: 99.5, P: 99.9 })],
      promotions: [auto("A"), typed("P")],
      others: [999, 60],
      total: 859.6,
    };
    expect(of(199.4, both)).toEqual([
      { code: null, amount: 99 },
      { code: "P", amount: 100 },
    ]);
  });

  it("a difference that is more than rounding is not hidden", () => {
    const wrong = { promotions: [typed("P")], others: [1000], total: 800 };
    expect(of(100, wrong)).toEqual([{ code: "P", amount: 100 }]);
  });
});
