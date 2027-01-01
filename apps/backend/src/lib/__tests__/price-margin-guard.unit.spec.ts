import { MarginReason, newOrLower, type SellingPrice } from "../price-margin-guard";

const p = (amount: number, more: Partial<SellingPrice> = {}): SellingPrice => ({
  amount,
  currency_code: "bdt",
  ...more,
});
const region = { rules: { region_id: "reg_1" } };
const change = (before: SellingPrice[], after: SellingPrice[], shopRegion?: string) =>
  newOrLower({ variant_id: "v", before, after }, shopRegion ?? "reg_1").sort((a, b) => a - b);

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

  it("the shop price saved over a removed region price: against the lower of the two", () => {
    const both = [p(150), p(95, region)];
    expect(change(both, [p(96)])).toEqual([]);
    expect(change(both, [p(95)])).toEqual([]);
    expect(change(both, [p(94)])).toEqual([94]);
    expect(change([p(95, region)], [p(96)])).toEqual([]);
    // The region's price stays: the others would pay less than before.
    expect(change(both, [p(96), p(95, region)])).toEqual([96]);
    expect(change([p(90), p(150, region)], [p(90)])).toEqual([90]);
    // The price of a region the shop does not sell in: nobody here paid it.
    expect(change(both, [p(96)], "reg_2")).toEqual([96]);
    expect(change([...both, p(40, { rules: { region_id: "reg_2" } })], [p(40)])).toEqual([40]);
    // A customer group without a price of its own in the region.
    const group = p(140, { rules: { "customer.groups.id": "g" } });
    expect(change([...both, group], [p(96), group])).toEqual([]);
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

  it("fifty prices of every kind, before and after, are compared quickly", () => {
    const many = (from: number) =>
      Array.from({ length: 50 }, (_, i) =>
        p(from + i, { min_quantity: i + 1, rules: i % 2 ? { region_id: `r${i}`, group: i } : {} }),
      );
    const start = Date.now();
    for (let i = 0; i < 20; i++) change(many(1000), many(900));
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

it("a reason keeps no control characters, and is not made of them", () => {
  expect(MarginReason.parse("\tOld\u0001stock\n")).toBe("Old stock");
  expect(MarginReason.safeParse("\u0001".repeat(10)).success).toBe(false);
});
