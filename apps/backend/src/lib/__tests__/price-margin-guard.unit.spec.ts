import { newOrLower, type SellingPrice } from "../price-margin-guard";

const p = (amount: number, more: Partial<SellingPrice> = {}): SellingPrice => ({
  amount,
  currency_code: "bdt",
  ...more,
});
const region = { rules: { region_id: "reg_1" } };
const change = (before: SellingPrice[], after: SellingPrice[]) =>
  newOrLower({ variant_id: "v", before, after }).sort((a, b) => a - b);

describe("newOrLower (issue 2435)", () => {
  it("a first price and a lower one count; the same and a higher one do not", () => {
    expect(change([], [p(100)])).toEqual([100]);
    expect(change([p(100)], [p(90)])).toEqual([90]);
    expect(change([p(100)], [p(100)])).toEqual([]);
    expect(change([p(100)], [p(110)])).toEqual([]);
    expect(change([p(100)], [])).toEqual([]);
  });

  it("only the shop's currency, whatever its case", () => {
    expect(change([], [p(1, { currency_code: "usd" })])).toEqual([]);
    expect(change([], [p(1, { currency_code: "BDT" })])).toEqual([1]);
  });

  it("the region's price over the shop price: lowered, or taken away to uncover a lower one", () => {
    const both = [p(50), p(100, region)];
    expect(change(both, both)).toEqual([]);
    expect(change(both, [p(50), p(90, region)])).toEqual([90]);
    // Nobody in the region paid 50 before.
    expect(change(both, [p(50)])).toEqual([50]);
    expect(change([p(100), p(50, region)], [p(100)])).toEqual([]);
    // Hidden behind the region's price, and still a selling price.
    expect(change([p(100), p(100, region)], [p(40), p(100, region)])).toEqual([40]);
  });

  it("quantity prices: from which quantity the customer pays less than before", () => {
    const tier = (amount: number, min_quantity: number, max_quantity: number | null = null) =>
      p(amount, { min_quantity, max_quantity });
    const before = [p(100), tier(80, 10)];
    expect(change(before, before)).toEqual([]);
    expect(change(before, [p(100), tier(80, 10, 19), tier(80, 20)])).toEqual([]);
    expect(change(before, [p(100), tier(80, 20)])).toEqual([]);
    expect(change(before, [p(100), tier(80, 5)])).toEqual([80]);
    expect(change(before, [p(100), tier(80, 10, 19), tier(70, 20)])).toEqual([70]);
    expect(change(before, [p(100)])).toEqual([]);
  });
});
