import { publicCoupon, type PromotionRow } from "../public-coupons";

const NOW = new Date("2027-01-25T06:00:00Z");
const promo = (over: Partial<PromotionRow> = {}): PromotionRow => ({
  id: "promo_1",
  code: "EID500",
  status: "active",
  is_automatic: false,
  metadata: null,
  campaign: { starts_at: "2027-01-20T00:00:00+06:00", ends_at: "2027-02-05T00:00:00+06:00" },
  application_method: { type: "fixed", value: 500, target_type: "order", currency_code: "bdt" },
  rules: [],
  ...over,
});

describe("public coupons on the offers hub (issue 243)", () => {
  it("shows only what the card needs, with the minimum order and the end", () => {
    expect(
      publicCoupon(
        promo({
          rules: [
            { attribute: "original_item_total", operator: "gte", values: [{ value: "5000" }] },
          ],
        }),
        NOW,
        "bdt",
      ),
    ).toEqual({
      code: "EID500",
      type: "fixed",
      value: 500,
      selected_products: false,
      minimum: 5000,
      ends_at: "2027-02-04T18:00:00.000Z",
    });
    expect(
      publicCoupon(
        promo({
          campaign: null,
          application_method: {
            type: "percentage",
            value: 10,
            target_type: "items",
            target_rules: [{ attribute: "items.product.id" }],
          },
        }),
        NOW,
        "bdt",
      ),
    ).toMatchObject({ type: "percentage", value: 10, selected_products: true, ends_at: null });
  });

  it("hides drafts, automatic promotions, codes outside their dates and private codes", () => {
    const hidden: Partial<PromotionRow>[] = [
      { status: "draft" },
      { status: "inactive" },
      { is_automatic: true },
      { metadata: { hide_from_offers: true } },
      { campaign: { starts_at: "2027-02-01T00:00:00Z" } },
      { campaign: { ends_at: "2027-01-01T00:00:00Z" } },
      { campaign: { budget: { limit: 100, used: 100 } } },
      // A customer-group condition: meant for some shoppers only.
      { rules: [{ attribute: "customer.groups.id", operator: "in", values: [{ value: "g" }] }] },
      // Delivery discounts are refused by the coupon route.
      { application_method: { type: "fixed", value: 60, target_type: "shipping_methods" } },
      { application_method: { type: "fixed", value: 0, target_type: "order" } },
      {
        application_method: { type: "fixed", value: 5, target_type: "order", currency_code: "usd" },
      },
      { application_method: { type: "percentage", value: 150, target_type: "order" } },
    ];
    for (const over of hidden)
      expect([over, publicCoupon(promo(over), NOW, "bdt")]).toEqual([over, null]);
    expect(
      publicCoupon(promo({ metadata: { hide_from_offers: false } }), NOW, "bdt"),
    ).not.toBeNull();
  });
});
