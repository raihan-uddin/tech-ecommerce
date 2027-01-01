import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { isShopPrice, loadShopPrices, shopPrice, type PriceCandidate } from "../shop-price";

const bdt = (amount: number, over: Partial<PriceCandidate> = {}): PriceCandidate => ({
  amount,
  currency_code: "bdt",
  price_list_id: null,
  rules_count: 0,
  min_quantity: null,
  max_quantity: null,
  ...over,
});

describe("the shop's cash price of a variant (issue 2312)", () => {
  it("is the plain BDT price", () => {
    expect(shopPrice([bdt(4500)])).toBe(4500);
    expect(shopPrice([{ amount: "4500", currency_code: "bdt" }])).toBe(4500);
  });

  it("is never the region price, a quantity price, a price list's price or another currency", () => {
    const others = [
      bdt(4200, { rules_count: 1 }), // "Price Bangladesh"
      bdt(4000, { min_quantity: 5 }),
      bdt(4100, { max_quantity: "10" }),
      bdt(3900, { price_list_id: "plist_flash" }),
      bdt(10, { currency_code: "usd" }),
    ];
    for (const p of others) expect(isShopPrice(p)).toBe(false);
    expect(shopPrice([...others, bdt(4500)])).toBe(4500);
    expect(shopPrice(others)).toBeNull();
    expect(shopPrice([])).toBeNull();
  });

  it("two plain BDT prices: the lower", () => {
    expect(shopPrice([bdt(5000), bdt(4500)])).toBe(4500);
  });
});

describe("what customers pay, for every variant (issue 2329)", () => {
  const container = (rows: object[]) => {
    const raw = jest.fn(async () => ({ rows }));
    const c = {
      resolve: (key: string) =>
        key === ContainerRegistrationKeys.PG_CONNECTION ? { raw } : undefined,
    } as unknown as MedusaContainer;
    return { c, raw };
  };
  const row = (variant_id: string, amount: number, over: object = {}) => ({
    variant_id,
    id: `price_${variant_id}_${amount}`,
    ...bdt(amount),
    price_rules: [],
    ...over,
  });

  it("the region price when set, else the shop price; one query for all variants", async () => {
    const { c, raw } = container([
      row("v1", 5000),
      row("v1", 4000, {
        rules_count: 1,
        price_rules: [{ attribute: "region_id", value: "reg_bd" }],
      }),
      row("v1", 3500, { min_quantity: 5 }),
      row("v2", 6000),
      // Only a quantity price: nothing customers pay for one unit.
      row("v3", 3000, { min_quantity: 5 }),
      // Only the region price.
      row("v4", 4500, {
        rules_count: 1,
        price_rules: [{ attribute: "region_id", value: "reg_bd" }],
      }),
    ]);
    const prices = await loadShopPrices(c);
    expect(raw).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(prices)).toEqual({
      v1: { shop: 5000, region: 4000, paid: 4000 },
      v2: { shop: 6000, region: null, paid: 6000 },
      v3: { shop: null, region: null, paid: null },
      v4: { shop: null, region: 4500, paid: 4500 },
    });
  });
});
