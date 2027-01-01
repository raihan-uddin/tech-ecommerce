import { AUDIT_PRICES_PER_ENTRY, campaignAudit } from "../fill-price-campaign";

describe("a campaign fill's activity log (issue 2391)", () => {
  const input = {
    price_list_id: "plist_1",
    campaign: {
      brand_ids: Array.from({ length: 2000 }, (_, i) => `brand_${i}`),
      category_ids: [],
      product_ids: [],
      type: "amount" as const,
      value: 300,
      include_below_margin: true,
    },
    reason: "Clear old stock",
    create: Array.from({ length: 150 }, (_, i) => ({ variant_id: `v${i}`, amount: 1000 + i })),
    delete: ["price_1"],
    before: null,
    sold_out: null,
    sold_out_before: null,
    counts: {
      products: 150,
      variants: 150,
      skipped: { call_for_price: 1, no_price: 0, too_big: 0, sold_out: 0, below_margin: 4 },
    },
    was: [
      { variant_id: "v0", amount: 1200 },
      { variant_id: "gone", amount: 900 },
    ],
  };

  it("puts the reason, discount and counts before the long scope; the margin in a cost field", () => {
    const [main] = campaignAudit(input);
    const after = main!.after as Record<string, unknown>;
    expect(Object.keys(after)).toEqual([
      "reason",
      "discount",
      "products",
      "variants",
      "skipped",
      "margin",
      "price_campaign",
    ]);
    expect(after.skipped).not.toHaveProperty("below_margin");
    expect(after.margin).toEqual({ below_margin: 4 });
  });

  it("records every variant's price before and after, a part at a time", () => {
    const [, ...parts] = campaignAudit(input);
    expect(parts).toHaveLength(Math.ceil(151 / AUDIT_PRICES_PER_ENTRY));
    const rows = parts.flatMap((p) => (p.after as { prices: unknown[] }).prices);
    expect(rows).toHaveLength(151);
    expect(rows).toEqual(
      expect.arrayContaining([
        { variant_id: "v0", was: 1200, now: 1000 },
        { variant_id: "gone", was: 900, now: null },
        { variant_id: "v149", was: null, now: 1149 },
      ]),
    );
    for (const p of parts) expect(JSON.stringify(p.after).length).toBeLessThan(16 * 1024);
  });

  it("records the kept copies of sold-out flash products too, marked (issue 2428)", () => {
    const copy = (variant_id: string, amount: number) => [
      { variant_id, amount, currency_code: "bdt" },
    ];
    const [, ...parts] = campaignAudit({
      ...input,
      create: [{ variant_id: "v0", amount: 1000 }],
      was: [],
      sold_out_before: { p1: copy("v1", 1600), p2: copy("v2", 100) },
      sold_out: { p1: copy("v1", 1800) },
    });
    expect(parts.map((p) => p.after)).toEqual([
      {
        part: 1,
        of: 1,
        prices: [
          { variant_id: "v0", was: null, now: 1000 },
          { variant_id: "v1", was: 1600, now: 1800, kept: true },
          { variant_id: "v2", was: 100, now: null, kept: true },
        ],
      },
    ]);
  });
});
