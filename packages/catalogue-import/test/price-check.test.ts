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

  it("lists price changes and ERP rows that are gone or inactive; counts each kind apart", () => {
    const products = [
      p(1, 100),
      p(2, 100),
      p(3, 100),
      p(4, null),
      p(5, 100),
      p(6, 100),
      p(7, 1, false),
      p(8, 100),
      p(9, 100),
    ];
    const on = (cash: number | null) => ({ cash, active: true });
    const live = new Map([
      [1, on(100)],
      [2, on(120)],
      [3, on(90)],
      [4, on(50)],
      [5, on(null)],
      [7, on(999)],
      [8, { cash: 100, active: false }],
      [9, { cash: 110, active: false }],
    ]);
    const changes = priceChanges(products, live);
    expect(
      changes.map((c) => [c.erp_id, c.imported, c.erp_now, c.missing_in_erp, c.inactive_in_erp]),
    ).toEqual([
      [2, 100, 120, false, false],
      [3, 100, 90, false, false],
      [4, null, 50, false, false],
      [5, 100, null, false, false],
      [6, 100, null, true, false],
      [8, 100, 100, false, true],
      [9, 100, 110, false, true],
    ]);
    expect(summarise(8, changes)).toEqual({
      checked: 8,
      changed: 5,
      up: 2,
      down: 1,
      now_priced: 1,
      now_unpriced: 1,
      missing_in_erp: 1,
      inactive_in_erp: 2,
    });
  });
});
