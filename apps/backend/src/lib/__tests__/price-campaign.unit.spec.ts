import {
  campaignAnswer,
  CampaignPreview,
  CampaignScope,
  salePrice,
  type CampaignPlan,
} from "../price-campaign";

describe("sale campaigns (issue 2391)", () => {
  it("takes a percentage or an amount off, in whole taka", () => {
    expect(salePrice(4999, { type: "percentage", value: 10 })).toBe(4499);
    expect(salePrice(1235, { type: "percentage", value: 15 })).toBe(1050);
    expect(salePrice(5000, { type: "amount", value: 300 })).toBe(4700);
    expect(salePrice(250, { type: "amount", value: 300 })).toBe(-50);
  });

  it("needs a scope and a sane discount", () => {
    const base = { type: "percentage", value: 10 };
    expect(CampaignScope.safeParse(base).success).toBe(false);
    expect(CampaignScope.safeParse({ ...base, brand_ids: ["b1"] }).success).toBe(true);
    expect(CampaignScope.safeParse({ ...base, value: 91, brand_ids: ["b1"] }).success).toBe(false);
    expect(
      CampaignScope.safeParse({ type: "amount", value: 5000, product_ids: ["p1"] }).success,
    ).toBe(true);
    expect(CampaignScope.safeParse({ ...base, value: 0, product_ids: ["p1"] }).success).toBe(false);
    // The preview alone takes the Owner's "include below the margin", with the same checks.
    const one = { ...base, product_ids: ["p1"], include_below_margin: true };
    expect(CampaignPreview.safeParse(one).success).toBe(true);
    expect(CampaignScope.safeParse(one).success).toBe(false);
    expect(CampaignPreview.safeParse({ ...one, value: 95 }).success).toBe(false);
  });

  const plan: CampaignPlan = {
    lines: [
      { product_id: "p1", variant_id: "v1", title: "A", price: 100, sale: 90, no_cost: false },
      { product_id: "p1", variant_id: "v2", title: "A", price: 200, sale: 180, no_cost: true },
      { product_id: "p2", variant_id: "v3", title: "B", price: 300, sale: 270, no_cost: true },
    ],
    held: [],
    skipped: [
      { product_id: "p3", title: "C", reason: "below_margin" },
      { product_id: "p4", title: "D", reason: "call_for_price" },
    ],
    lowest_margin_pct: 12.5,
  };

  it("counts products and reasons; margins and names below it only with cost.view", () => {
    const blind = campaignAnswer(plan, false);
    expect(blind).toMatchObject({
      products: 2,
      variants: 3,
      lines_cut: false,
      skipped: { below_margin: 1, call_for_price: 1, no_price: 0, too_big: 0, sold_out: 0 },
    });
    expect(blind).not.toHaveProperty("lowest_margin_pct");
    expect(blind).not.toHaveProperty("below_margin_products");
    expect(blind.lines[0]).not.toHaveProperty("no_cost");
    expect(campaignAnswer(plan, true)).toMatchObject({
      lowest_margin_pct: 12.5,
      not_checked: 2,
      below_margin_products: [{ product_id: "p3", title: "C" }],
    });
  });
});
