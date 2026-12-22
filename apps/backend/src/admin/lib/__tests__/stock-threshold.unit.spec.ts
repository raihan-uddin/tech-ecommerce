import { productThreshold, thresholdText } from "../stock-threshold";

describe("a product's own low-stock level (issue 817)", () => {
  it("reads a whole number from 1 to 1000; anything else is the shop's level", () => {
    expect(productThreshold({ in_stock_min: 6 })).toBe(6);
    for (const v of [0, -1, 2.5, 1001, "6", null, undefined]) {
      expect(productThreshold({ in_stock_min: v })).toBeNull();
    }
    expect(productThreshold(null)).toBeNull();
  });
  it("the box: empty is the shop's level, else 1 to 1000", () => {
    expect(thresholdText("")).toEqual({ ok: true, value: null });
    expect(thresholdText(" 7 ")).toEqual({ ok: true, value: 7 });
    for (const bad of ["0", "1001", "2.5", "-3", "abc"]) expect(thresholdText(bad).ok).toBe(false);
  });
});
