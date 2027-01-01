import { losesSpecialPrice } from "../special-prices";

const p = (amount: number, more: object = {}) => ({ amount, currency_code: "bdt", ...more });
const loses = (before: object[], after: object[]) =>
  losesSpecialPrice([{ variant_id: "v", before, after } as never]);

const region = { rules: { region_id: "reg_1" } };
const group = { rules: { "customer.groups.id": "g" } };
const total = (...rules: [string, unknown][]) => ({
  rules: { item_total: rules.map(([operator, value]) => ({ operator, value })) },
});

describe("losesSpecialPrice (issue 2444)", () => {
  it.each([
    ["a group's", group],
    ["a group's in the region", { rules: { ...region.rules, ...group.rules } }],
    ["from an order total", total(["gte", 5000])],
    ["from a quantity", { min_quantity: 5 }],
    ["up to a quantity", { max_quantity: 5 }],
  ])("%s price: left out, or made everyone's", (_name, special) => {
    const before = [p(5000), p(4200, special)];
    expect(loses(before, [p(5000)])).toBe(true);
    expect(loses(before, [p(5000), p(4200)])).toBe(true);
    expect(loses(before, [p(5000), p(4200, region)])).toBe(true);
    expect(loses(before, [])).toBe(true);
    // Sent back, also with another amount.
    expect(loses(before, [p(4900), p(4200, special)])).toBe(false);
    expect(loses(before, [p(5000), p(4100, special)])).toBe(false);
  });

  it("the normal price and a region's have their own cell: they may go", () => {
    expect(loses([p(5000), p(4500, region), p(40, { currency_code: "usd" })], [p(5000)])).toBe(
      false,
    );
    expect(loses([p(5000)], [p(5000), p(4200, group)])).toBe(false);
  });

  it("another operator, quantity, group or currency is another price; the order of rules is not", () => {
    const from = p(4000, total(["gte", 5000], ["lt", 9000]));
    expect(loses([from], [p(4000, total(["lt", 9000], ["gte", 5000]))])).toBe(false);
    expect(loses([from], [p(4000, total(["gte", 5000]))])).toBe(true);
    expect(loses([from], [p(4000, total(["gt", 5000], ["lt", 9000]))])).toBe(true);
    expect(loses([p(1, { min_quantity: 5 })], [p(1, { min_quantity: 6 })])).toBe(true);
    expect(loses([p(1, group)], [p(1, { rules: { "customer.groups.id": "h" } })])).toBe(true);
    expect(loses([p(1, group)], [p(1, { ...group, currency_code: "usd" })])).toBe(true);
  });
});
