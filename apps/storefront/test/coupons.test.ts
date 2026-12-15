import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import { couponDescription, toCoupons } from "../src/lib/catalog/coupons.ts";

// Coupon codes on the offers hub (issue 243): the card's words come from the promotion's rule.

const NOW = Date.parse("2027-01-25T06:00:00Z");
const t = (messages: typeof en, locale: "en" | "bn") => {
  const tr = createTranslator({ locale, messages, namespace: "offers" });
  return (key: string, values?: Record<string, string>) =>
    tr(key as Parameters<typeof tr>[0], values);
};

describe("coupons from the Store API", () => {
  it("keeps well-formed live codes; drops ended and malformed ones", () => {
    const list = toCoupons(
      [
        {
          code: "EID500",
          type: "fixed",
          value: 500,
          minimum: 5000,
          ends_at: "2027-02-04T18:00:00Z",
        },
        {
          code: "TEN",
          type: "percentage",
          value: 10,
          selected_products: true,
          minimum: null,
          ends_at: null,
        },
        { code: "OLD", type: "fixed", value: 100, ends_at: "2027-01-01T00:00:00Z" },
        { code: "", type: "fixed", value: 100 },
        { code: "FREE", type: "free", value: 1 },
        { code: "ZERO", type: "fixed", value: 0 },
      ],
      NOW,
    );
    expect(list.map((c) => c.code)).toEqual(["EID500", "TEN"]);
    expect(list[1]).toMatchObject({ selectedProducts: true, minimum: null, endsAt: null });
    expect(toCoupons(undefined, NOW)).toEqual([]);
  });

  it("describes the real rule: taka or percent off, selected products, minimum order", () => {
    const [fixed, percent] = toCoupons(
      [
        { code: "EID500", type: "fixed", value: 500, minimum: 11000, ends_at: null },
        { code: "TEN", type: "percentage", value: 10, selected_products: true },
      ],
      NOW,
    );
    expect(couponDescription(fixed!, t(en, "en"))).toBe("৳500 off · on orders of ৳11,000 or more");
    expect(couponDescription(percent!, t(en, "en"))).toBe("10% off selected products");
    // Bangla words, Latin digits for the prices.
    expect(couponDescription(fixed!, t(bn, "bn"))).toBe("৳500 ছাড় · ৳11,000 বা তার বেশি অর্ডারে");
    expect(couponDescription(percent!, t(bn, "bn"))).toBe("নির্বাচিত পণ্যে 10% ছাড়");
  });
});
