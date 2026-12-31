import { cardOutOfRange, pricesToSave, readPrices, regionConflict } from "../product-price";

const shop = { id: "price_shop", amount: 5000, currency_code: "bdt", rules: {} };
const region = {
  id: "price_region",
  amount: 4500,
  currency_code: "bdt",
  rules: { region_id: "reg_bd" },
};
const usd = { id: "price_usd", amount: 40, currency_code: "usd", rules: {} };

describe("the product page's Price box (issue 2303)", () => {
  it("reads Price BDT, Price Bangladesh, and what customers pay (the region's when set)", () => {
    expect(readPrices([shop])).toEqual({ shop: 5000, region: null, paid: 5000 });
    expect(readPrices([shop, region])).toEqual({ shop: 5000, region: 4500, paid: 4500 });
    expect(readPrices([region])).toEqual({ shop: null, region: 4500, paid: 4500 });
    expect(readPrices([])).toEqual({ shop: null, region: null, paid: null });
    expect(readPrices(undefined)).toEqual({ shop: null, region: null, paid: null });
  });

  it("a price for a quantity is neither the shop's nor the region's price", () => {
    const tier = { id: "t", amount: 4000, currency_code: "bdt", min_quantity: 10, rules: {} };
    expect(readPrices([tier]).shop).toBeNull();
    expect(readPrices([tier, shop]).shop).toBe(5000);
  });

  it("a region price that differs is a conflict; an equal one or none is not", () => {
    expect(regionConflict(4500, 5000)).toBe(true);
    expect(regionConflict(5000, 5000)).toBe(false);
    expect(regionConflict(null, 5000)).toBe(false);
  });

  it("changes Price BDT by its id and sends every other price back as it is", () => {
    expect(pricesToSave([shop, region, usd], 5200, false)).toEqual([
      { id: "price_shop", amount: 5200, currency_code: "bdt" },
      { id: "price_region", amount: 4500, currency_code: "bdt", rules: { region_id: "reg_bd" } },
      { id: "price_usd", amount: 40, currency_code: "usd" },
    ]);
  });

  it("leaves Price Bangladesh out when asked to remove it", () => {
    expect(pricesToSave([shop, region], 5200, true)).toEqual([
      { id: "price_shop", amount: 5200, currency_code: "bdt" },
    ]);
  });

  it("adds Price BDT when the variant has none (a product without a price)", () => {
    expect(pricesToSave([], 5200, false)).toEqual([{ amount: 5200, currency_code: "bdt" }]);
    expect(pricesToSave(null, 5200, true)).toEqual([{ amount: 5200, currency_code: "bdt" }]);
    expect(pricesToSave([region], 5200, true)).toEqual([{ amount: 5200, currency_code: "bdt" }]);
  });

  it("keeps a price's quantities", () => {
    const tier = {
      id: "t",
      amount: 4000,
      currency_code: "bdt",
      min_quantity: 10,
      max_quantity: null,
      rules: {},
    };
    expect(pricesToSave([shop, tier], 5100, true)).toEqual([
      { id: "price_shop", amount: 5100, currency_code: "bdt" },
      { id: "t", amount: 4000, currency_code: "bdt", min_quantity: 10 },
    ]);
  });

  it("warns when the card price falls outside the new price … 1.5 × it", () => {
    expect(cardOutOfRange(null, 5000)).toBe(false);
    expect(cardOutOfRange(5500, 5000)).toBe(false);
    expect(cardOutOfRange(7500, 5000)).toBe(false);
    expect(cardOutOfRange(4900, 5000)).toBe(true);
    expect(cardOutOfRange(7600, 5000)).toBe(true);
  });
});
