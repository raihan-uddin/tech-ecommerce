import { describe, expect, it } from "vitest";
import { couponPart, discountLines } from "../src/coupon-part.ts";

const line = (...adjustments: { code: string; amount: unknown }[]) => ({ adjustments });

describe("what the coupon gave of a discount (issue 2045)", () => {
  it("only its own amount when an automatic promotion runs too, over all lines", () => {
    const lines = [
      line({ code: "AUTO10", amount: 450 }, { code: "SAVE500", amount: "300" }),
      line({ code: "SAVE500", amount: 200 }),
      { adjustments: null },
    ];
    expect(couponPart(lines, "SAVE500", 950)).toBe(500);
  });

  it("nothing without a coupon, or when it only lowers the delivery", () => {
    const lines = [line({ code: "AUTO10", amount: 450 })];
    expect(couponPart(lines, null, 450)).toBe(0);
    expect(couponPart(lines, "FREESHIP", 450)).toBe(0);
    expect(couponPart([], "SAVE500", 0)).toBe(0);
  });

  it("the whole discount when it is the only one: broken thirds, VAT on top", () => {
    const third = line({ code: "SAVE500", amount: 500 / 3 });
    expect(couponPart([third, third, third], "SAVE500", 500)).toBe(500);
    expect(couponPart([line({ code: "SAVE500", amount: 500 })], "SAVE500", 575)).toBe(575);
  });
});

describe("the discount lines in whole taka", () => {
  it("coupon only, automatic only, both, none", () => {
    expect(discountLines(500, 500)).toEqual({ automatic: 0, coupon: 500 });
    expect(discountLines(450, 0)).toEqual({ automatic: 450, coupon: 0 });
    expect(discountLines(950, 500)).toEqual({ automatic: 450, coupon: 500 });
    expect(discountLines(0, 0)).toEqual({ automatic: 0, coupon: 0 });
  });

  it("an older order with paisa: every line as shown adds up to the total", () => {
    // ৳500 − 62.50 + 60 = 497.50, shown as 500 − 62 + 60 = 498
    const one = { others: [500, 60], total: 497.5 };
    expect(discountLines(62.5, 62.5, one)).toEqual({ automatic: 0, coupon: 62 });
    // ৳999 − 199.40 + 60 = 859.60, shown as 999 − 99 − 100 + 60 = 860
    const both = { others: [999, 60], total: 859.6 };
    expect(discountLines(199.4, 99.9, both)).toEqual({ automatic: 99, coupon: 100 });
  });

  it("a difference that is more than rounding stays as it is", () => {
    expect(discountLines(100, 100, { others: [1000], total: 800 }).coupon).toBe(100);
  });
});
