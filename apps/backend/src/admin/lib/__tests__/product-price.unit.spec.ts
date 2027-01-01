import { cardOutOfRange, regionConflict } from "../product-price";

describe("the product page's Price box (issue 2303)", () => {
  it("a region price that differs is a conflict; an equal one or none is not", () => {
    expect(regionConflict(4500, 5000)).toBe(true);
    expect(regionConflict(5000, 5000)).toBe(false);
    expect(regionConflict(null, 5000)).toBe(false);
  });

  it("warns when the card price falls outside the new price … 1.5 × it", () => {
    expect(cardOutOfRange(null, 5000)).toBe(false);
    expect(cardOutOfRange(5500, 5000)).toBe(false);
    expect(cardOutOfRange(7500, 5000)).toBe(false);
    expect(cardOutOfRange(4900, 5000)).toBe(true);
    expect(cardOutOfRange(7600, 5000)).toBe(true);
  });
});
