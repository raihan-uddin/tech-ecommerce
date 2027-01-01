import { SetShopPriceBody } from "../../../api/admin/variants/[id]/shop-price/route";
import { assertCardForSave, assertCardFitsNewPrice } from "../set-variant-shop-price";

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

  it("takes a card price with the amount: whole taka above 0, or null to remove it", () => {
    const ok = (card_amount: unknown) =>
      SetShopPriceBody.safeParse({ amount: 5000, card_amount }).success;
    expect(ok(6000)).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok(0)).toBe(false);
    expect(ok(-1)).toBe(false);
    expect(ok(6000.5)).toBe(false);
    expect(ok("6000")).toBe(false);
  });

  it("checks a card price sent with the save against the new price customers pay", () => {
    // Cash 10000 → 10500 with card 10300: the current card no longer fits; a new one does.
    expect(() => assertCardForSave(undefined, 10300, 10000, 10500)).toThrow(/card price \(10300\)/);
    expect(() => assertCardForSave(10815, 10300, 10000, 10500)).not.toThrow();
    // Cash 10000 → 5000 with card 12000 → 6000.
    expect(() => assertCardForSave(6000, 12000, 10000, 5000)).not.toThrow();
    expect(() => assertCardForSave(null, 12000, 10000, 5000)).not.toThrow(); // removed
    expect(() => assertCardForSave(7501, 12000, 10000, 5000)).toThrow(
      "The card price must be between the cash price (5000) and 1.5 × it (7500); got 7501.",
    );
    expect(() => assertCardForSave(4999, null, 10000, 5000)).toThrow(/between the cash price/);
    // Sent, it is checked even when what customers pay stays.
    expect(() => assertCardForSave(9999, 4600, 4500, 4500)).toThrow(/between the cash price/);
  });
});
