// Pre-launch price refresh check (#67): what the last import loaded vs the live ERP price now.
import type { MergedProduct } from "./merge.ts";

export type PriceChange = {
  erp_id: number;
  sku: string;
  name: string;
  /** Cash price in the last import (null = call for price). */
  imported: number | null;
  /** Live ERP cash price, rounded up as the import does (null = no price in the ERP now). */
  erp_now: number | null;
  /** The ERP row is gone or inactive: nothing to refresh, check by hand. */
  missing_in_erp: boolean;
};

/** Published products whose live ERP price differs from the imported one, in ERP id order. */
export function priceChanges(
  products: MergedProduct[],
  live: Map<number, number | null>,
): PriceChange[] {
  return products
    .filter((p) => p.published)
    .sort((a, b) => a.erp_id - b.erp_id)
    .filter((p) => !live.has(p.erp_id) || live.get(p.erp_id) !== p.prices.cash)
    .map((p) => ({
      erp_id: p.erp_id,
      sku: p.sku,
      name: p.name,
      imported: p.prices.cash,
      erp_now: live.get(p.erp_id) ?? null,
      missing_in_erp: !live.has(p.erp_id),
    }));
}

/** Counts for the console and the owner's sign-off (no amounts). */
export function summarise(checked: number, changes: PriceChange[]) {
  const n = (pred: (c: PriceChange) => boolean) => changes.filter(pred).length;
  return {
    checked,
    changed: changes.length,
    up: n((c) => c.imported !== null && c.erp_now !== null && c.erp_now > c.imported),
    down: n((c) => c.imported !== null && c.erp_now !== null && c.erp_now < c.imported),
    now_priced: n((c) => c.imported === null && c.erp_now !== null),
    now_unpriced: n((c) => !c.missing_in_erp && c.imported !== null && c.erp_now === null),
    missing_in_erp: n((c) => c.missing_in_erp),
  };
}
