import { describe, expect, it } from "vitest";
import { importedCash } from "../src/erp.ts";
import type { MergedProduct } from "../src/merge.ts";
import { priceChanges, summarise } from "../src/price-check.ts";

const p = (erp_id: number, cash: number | null, published = true): MergedProduct =>
  ({ erp_id, sku: `S${erp_id}`, name: `P${erp_id}`, published, prices: { cash } }) as MergedProduct;

describe("price check (#67)", () => {
  it("rounds the live ERP price the way the import does", () => {
    expect(importedCash("23.30")).toBe(24);
    expect(importedCash("100.00")).toBe(100);
    expect(importedCash("0.00")).toBeNull();
    expect(importedCash(null)).toBeNull();
  });

  it("lists only published products whose price changed, and counts the kinds of change", () => {
    const products = [
      p(1, 100),
      p(2, 100),
      p(3, 100),
      p(4, null),
      p(5, 100),
      p(6, 100),
      p(7, 1, false),
    ];
    const live = new Map<number, number | null>([
      [1, 100],
      [2, 120],
      [3, 90],
      [4, 50],
      [5, null],
      [7, 999],
    ]);
    const changes = priceChanges(products, live);
    expect(changes.map((c) => [c.erp_id, c.imported, c.erp_now, c.missing_in_erp])).toEqual([
      [2, 100, 120, false],
      [3, 100, 90, false],
      [4, null, 50, false],
      [5, 100, null, false],
      [6, 100, null, true],
    ]);
    expect(summarise(6, changes)).toEqual({
      checked: 6,
      changed: 5,
      up: 1,
      down: 1,
      now_priced: 1,
      now_unpriced: 1,
      missing_in_erp: 1,
    });
  });
});
