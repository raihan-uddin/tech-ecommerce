import { describe, expect, it } from "vitest";
import { bulkTable, quantityRange } from "../src/lib/catalog/quantity-prices.ts";

// Bulk pricing table (issue 905): columns from the quantities where a unit price changes.
const tier = (min_quantity: number, max_quantity: number | null, amount: number) => ({
  min_quantity,
  max_quantity,
  amount,
});

describe("bulkTable", () => {
  it("is null when no variant has more than one price level", () => {
    expect(bulkTable([])).toBeNull();
    expect(bulkTable([{ variant_id: "v1", tiers: [tier(1, null, 2850)] }])).toBeNull();
  });

  it("one variant: a column per tier", () => {
    const table = bulkTable([
      { variant_id: "v1", tiers: [tier(1, 4, 2850), tier(5, 9, 2800), tier(10, null, 2750)] },
    ])!;
    expect(table.columns.map(quantityRange)).toEqual(["1–4", "5–9", "10+"]);
    expect(table.rows).toEqual([{ variantId: "v1", amounts: [2850, 2800, 2750] }]);
  });

  it("several variants: shared columns, each row at its own price for that quantity", () => {
    const table = bulkTable([
      { variant_id: "v1", tiers: [tier(1, 4, 100), tier(5, null, 90)] },
      { variant_id: "v2", tiers: [tier(1, 9, 200), tier(10, null, 180)] },
      { variant_id: "v3", tiers: [tier(1, null, 300)] }, // no bulk price: left out
    ])!;
    expect(table.columns.map(quantityRange)).toEqual(["1–4", "5–9", "10+"]);
    expect(table.rows).toEqual([
      { variantId: "v1", amounts: [100, 90, 90] },
      { variantId: "v2", amounts: [200, 200, 180] },
    ]);
  });

  it("names a one-unit range by its number", () => {
    expect(quantityRange({ from: 1, to: 1 })).toBe("1");
  });
});
