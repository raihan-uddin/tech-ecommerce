import { cardBlocksSave, cardOutOfRange, paidAfterSave, regionConflict } from "../product-price";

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

  it("checks the card price against what customers will pay, as the server does (issue 2350)", () => {
    expect(paidAfterSave(4500, false, 5200)).toBe(4500); // the region price stays
    expect(paidAfterSave(4500, true, 5200)).toBe(5200);
    expect(paidAfterSave(null, false, 5200)).toBe(5200);
    expect(cardBlocksSave(6000, 4500, 3000)).toBe(true);
    expect(cardBlocksSave(6000, 4500, 5000)).toBe(false);
    expect(cardBlocksSave(null, 4500, 3000)).toBe(false);
    // What customers pay stays (a region price kept): not checked, as the server.
    expect(cardBlocksSave(9999, 4500, 4500)).toBe(false);
  });
});
