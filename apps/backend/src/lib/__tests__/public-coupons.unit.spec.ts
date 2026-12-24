import type { MedusaContainer } from "@medusajs/framework/types";
import { listPublicCoupons, publicCoupon, type PromotionRow } from "../public-coupons";

const NOW = new Date("2027-01-25T06:00:00Z");
const promo = (over: Partial<PromotionRow> = {}): PromotionRow => ({
  id: "promo_1",
  code: "EID500",
  status: "active",
  is_automatic: false,
  metadata: { show_on_offers: true },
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

  it("keeps a code limited per customer when others have used it", () => {
    const budget = { type: "use_by_attribute", attribute: "customer_id", limit: 1, used: 40 };
    expect(
      publicCoupon(promo({ metadata: { show_on_offers: true }, campaign: { budget } }), NOW, "bdt"),
    ).not.toBeNull();
  });

  it("hides drafts, automatic promotions, codes outside their dates and private codes", () => {
    const hidden: Partial<PromotionRow>[] = [
      { status: "draft" },
      { status: "inactive" },
      { is_automatic: true },
      // Not published by staff: an active code without the flag (the default) stays private.
      { metadata: null },
      { metadata: {} },
      { metadata: { show_on_offers: false } },
      { metadata: { show_on_offers: "true" } },
      { campaign: { starts_at: "2027-02-01T00:00:00Z" } },
      { campaign: { ends_at: "2027-01-01T00:00:00Z" } },
      { campaign: { budget: { limit: 100, used: 100 } } },
      { limit: 100, used: 100 },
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
      publicCoupon(promo({ metadata: { show_on_offers: true, note: "x" } }), NOW, "bdt"),
    ).not.toBeNull();
  });
});

describe("GET /store/offers/coupons list (issue 243)", () => {
  it("returns only codes staff published, with only the card's fields", async () => {
    const rows = [
      promo({ code: "PUBLIC", metadata: { show_on_offers: true }, limit: 100, used: 99 }),
      // Active, in date, a code, no conditions, but never published: not returned.
      promo({ code: "STAFFONLY", metadata: null }),
      promo({ code: "PARTNER", metadata: { partner: "x" } }),
    ];
    const scope = {
      resolve: () => ({ graph: async () => ({ data: rows }) }),
    } as unknown as MedusaContainer;
    const list = await listPublicCoupons(scope, "bdt", NOW);
    expect(list.map((c) => c.code)).toEqual(["PUBLIC"]);
    expect(Object.keys(list[0]!).sort()).toEqual(
      ["code", "ends_at", "minimum", "selected_products", "type", "value"].sort(),
    );
  });
});
