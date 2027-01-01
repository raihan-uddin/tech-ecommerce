import { SetShopPriceBody } from "../../../api/admin/variants/[id]/shop-price/route";
import { assertCardFitsNewPrice } from "../set-variant-shop-price";

describe("the shop price save: call for price off and the card price (issue 2350)", () => {
  it("accepts call_for_price: false with the amount; nothing else for it", () => {
    expect(SetShopPriceBody.safeParse({ amount: 5000, call_for_price: false }).success).toBe(true);
    expect(SetShopPriceBody.safeParse({ amount: 5000 }).success).toBe(true);
    expect(SetShopPriceBody.safeParse({ amount: 5000, call_for_price: true }).success).toBe(false);
    expect(SetShopPriceBody.safeParse({ amount: 5000, call_for_price: "no" }).success).toBe(false);
  });

  it("keeps the card price within 1–1.5 × the new price customers pay", () => {
    expect(() => assertCardFitsNewPrice(null, 5000, 9000)).not.toThrow(); // no card price
    expect(() => assertCardFitsNewPrice(6000, 5000, 4000)).not.toThrow(); // 6000 = 1.5 × 4000
    expect(() => assertCardFitsNewPrice(6000, 5000, 6000)).not.toThrow(); // card = cash
    expect(() => assertCardFitsNewPrice(6000, null, 5000)).not.toThrow(); // from no price
    expect(() => assertCardFitsNewPrice(6000, 5000, 3999)).toThrow(
      "This price leaves the card price (6000) outside 3999–5998 (1 to 1.5 × the cash price). " +
        "Change or remove the card price first, then set this price.",
    );
    expect(() => assertCardFitsNewPrice(6000, 5000, 6001)).toThrow(/card price \(6000\) outside/);
    expect(() => assertCardFitsNewPrice(6000, null, 3000)).toThrow(/card price/);
  });

  it("is not checked when what customers pay stays (a Price BDT save under a region price)", () => {
    expect(() => assertCardFitsNewPrice(9999, 4500, 4500)).not.toThrow();
  });
});
