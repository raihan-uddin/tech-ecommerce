import { describe, expect, it } from "vitest";
import { couponPart } from "../src/coupon-part.ts";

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
