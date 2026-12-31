import { isShopPrice, shopPrice, type PriceCandidate } from "../shop-price";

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
