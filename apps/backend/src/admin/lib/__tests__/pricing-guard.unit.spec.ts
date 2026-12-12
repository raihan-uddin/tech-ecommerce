import { belowMinMargin, lowestAllowedPrice } from "../pricing-guard";

describe("belowMinMargin", () => {
  it("with no minimum, warns only below cost", () => {
    expect(belowMinMargin(999, 1000, 0)).toBe(true);
    expect(belowMinMargin(1000, 1000, 0)).toBe(false);
    expect(belowMinMargin(1000, 1000, undefined)).toBe(false);
  });

  it("uses margin on price: 10% minimum on cost 900 allows 1000, not 999", () => {
    expect(belowMinMargin(1000, 900, 10)).toBe(false);
    expect(belowMinMargin(999, 900, 10)).toBe(true);
  });

  it("never warns without a price, a cost or with zero values", () => {
    expect(belowMinMargin(null, 900, 10)).toBe(false);
    expect(belowMinMargin(1000, null, 10)).toBe(false);
    expect(belowMinMargin(1000, undefined, 10)).toBe(false);
    expect(belowMinMargin(0, 900, 10)).toBe(false);
    expect(belowMinMargin(1000, 0, 10)).toBe(false);
  });
});

describe("lowestAllowedPrice", () => {
  it("rounds up to whole taka and agrees with belowMinMargin", () => {
    expect(lowestAllowedPrice(900, 10)).toBe(1000);
    expect(lowestAllowedPrice(1000, 0)).toBe(1000);
    const p = lowestAllowedPrice(1234, 12);
    expect(belowMinMargin(p, 1234, 12)).toBe(false);
    expect(belowMinMargin(p - 1, 1234, 12)).toBe(true);
  });
});
