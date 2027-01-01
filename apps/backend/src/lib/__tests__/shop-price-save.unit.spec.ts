import { storedRules } from "../rbac/product-write";
import { countSpecialPrices, pricesToSave, readShopPrice } from "../shop-price";

// As a graph query answers a variant's prices (VARIANT_PRICE_FIELDS).
const shop = { id: "price_shop", amount: 5000, currency_code: "bdt", rules_count: 0 };
const region = {
  id: "price_region",
  amount: 4500,
  currency_code: "bdt",
  rules_count: 1,
  price_rules: [{ attribute: "region_id", value: "reg_bd" }],
};
const usd = { id: "price_usd", amount: 40, currency_code: "usd", rules_count: 0 };
const tier = { id: "t", amount: 4000, currency_code: "bdt", min_quantity: "10", rules_count: 0 };

describe("reading and saving the shop price of a variant (issues 2303, 2311, 2307)", () => {
  it("reads Price BDT, Price Bangladesh, and what customers pay (the region's when set)", () => {
    expect(readShopPrice([shop])).toEqual({ shop: 5000, region: null, paid: 5000 });
    expect(readShopPrice([region, tier, shop])).toEqual({ shop: 5000, region: 4500, paid: 4500 });
    expect(readShopPrice([region])).toEqual({ shop: null, region: 4500, paid: 4500 });
    expect(readShopPrice([])).toEqual({ shop: null, region: null, paid: null });
    expect(readShopPrice(undefined)).toEqual({ shop: null, region: null, paid: null });
  });

  it("a quantity price or a price-list price is neither the shop's nor the region's price", () => {
    const deal = { ...shop, id: "d", amount: 3000, price_list_id: "plist_1" };
    const regionTier = { ...region, id: "rq", min_quantity: 5 };
    expect(readShopPrice([tier, deal, regionTier])).toEqual({
      shop: null,
      region: null,
      paid: null,
    });
  });

  it("counts the special prices: a group's, a quantity's; no list, region or other currency", () => {
    const group = {
      ...region,
      id: "g",
      price_rules: [{ attribute: "customer.groups.id", value: "g" }],
    };
    const both = {
      ...region,
      id: "gr",
      rules_count: 2,
      price_rules: [...region.price_rules, ...group.price_rules],
    };
    const deal = { ...tier, id: "d", price_list_id: "plist_1" };
    expect(countSpecialPrices([shop, region, usd, deal])).toBe(0);
    expect(countSpecialPrices([shop, region, usd, deal, tier, group, both])).toBe(3);
    expect(countSpecialPrices(undefined)).toBe(0);
  });

  it("changes Price BDT by its id and sends every other own price back as it is", () => {
    expect(pricesToSave([shop, region, usd, tier], 5200, false)).toEqual([
      { id: "price_shop", amount: 5200, currency_code: "bdt" },
      // Without its rules: Medusa keeps them, with their operator.
      { id: "price_region", amount: 4500, currency_code: "bdt" },
      { id: "price_usd", amount: 40, currency_code: "usd" },
      { id: "t", amount: 4000, currency_code: "bdt", min_quantity: 10 },
    ]);
  });

  it("leaves Price Bangladesh out when asked; never sends a price-list price", () => {
    const deal = { ...shop, id: "d", amount: 3000, price_list_id: "plist_1" };
    expect(pricesToSave([shop, region, deal], 5200, true)).toEqual([
      { id: "price_shop", amount: 5200, currency_code: "bdt" },
    ]);
  });

  it("a group's price in the region is not Price Bangladesh, and stays (issue 2444)", () => {
    const group = { attribute: "customer.groups.id", value: "cusgroup_1" };
    const ours = { ...region, id: "g", amount: 500, price_rules: [...region.price_rules, group] };
    expect(readShopPrice([ours, shop])).toEqual({ shop: 5000, region: null, paid: 5000 });
    expect(readShopPrice([ours, region, shop]).region).toBe(4500);
    expect(pricesToSave([ours, region, shop], 5200, true)).toEqual([
      { id: "g", amount: 500, currency_code: "bdt" },
      { id: "price_shop", amount: 5200, currency_code: "bdt" },
    ]);
  });

  it("a price's rules are read with their operator, as Medusa takes them (issue 2444)", () => {
    const total = (operator: string, value: string) => ({
      attribute: "item_total",
      operator,
      value,
    });
    expect(
      storedRules({
        price_rules: [
          { attribute: "region_id", operator: "eq", value: "reg_bd" },
          total("gte", "5000"),
          total("lt", "9000"),
        ],
      }),
    ).toEqual({
      region_id: "reg_bd",
      item_total: [
        { operator: "gte", value: 5000 },
        { operator: "lt", value: 9000 },
      ],
    });
    const both = [
      { operator: "eq", value: 5000 },
      { operator: "gte", value: 4000 },
    ];
    const rules = [total("eq", "5000"), total("gte", "4000")];
    expect(storedRules({ price_rules: rules })).toEqual({ item_total: both });
    expect(storedRules({ price_rules: rules.reverse() })).toEqual({ item_total: both.reverse() });
  });

  it("adds Price BDT when the variant has none; keeps one when it had two", () => {
    expect(pricesToSave([], 5200, false)).toEqual([{ amount: 5200, currency_code: "bdt" }]);
    expect(pricesToSave(null, 5200, true)).toEqual([{ amount: 5200, currency_code: "bdt" }]);
    expect(pricesToSave([region], 5200, true)).toEqual([{ amount: 5200, currency_code: "bdt" }]);
    expect(pricesToSave([shop, { ...shop, id: "dup", amount: 4900 }], 5100, false)).toEqual([
      { id: "price_shop", amount: 5100, currency_code: "bdt" },
    ]);
  });
});
