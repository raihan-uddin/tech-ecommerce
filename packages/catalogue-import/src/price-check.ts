// Pre-launch price refresh check (#67): what the last import loaded vs the live ERP price now.
import type { LivePrice } from "./erp.ts";
import type { MergedProduct } from "./merge.ts";

export type PriceChange = {
  erp_id: number;
  sku: string;
  name: string;
  /** Cash price in the last import (null = call for price). */
  imported: number | null;
  /** Live ERP cash price, rounded up as the import does (null = no price in the ERP now). */
  erp_now: number | null;
  /** The ERP row is gone: nothing to refresh, check by hand. */
  missing_in_erp: boolean;
  /** The ERP row exists but is inactive (status ≠ 1): the shop may have retired it. */
  inactive_in_erp: boolean;
};

/**
 * Published products whose live ERP price differs from the imported one, or whose ERP row is gone
 * or inactive, in ERP id order.
 */
export function priceChanges(
  products: MergedProduct[],
  live: Map<number, LivePrice>,
): PriceChange[] {
  return products
    .filter((p) => p.published)
    .sort((a, b) => a.erp_id - b.erp_id)
    .flatMap((p) => {
      const l = live.get(p.erp_id);
      if (l && l.active && l.cash === p.prices.cash) return [];
      return [
        {
          erp_id: p.erp_id,
          sku: p.sku,
          name: p.name,
          imported: p.prices.cash,
          erp_now: l?.cash ?? null,
          missing_in_erp: !l,
          inactive_in_erp: !!l && !l.active,
        },
      ];
    });
}

/** Counts for the console and the owner's sign-off (no amounts). */
export function summarise(checked: number, changes: PriceChange[]) {
  const n = (pred: (c: PriceChange) => boolean) => changes.filter(pred).length;
  const priced = (c: PriceChange) => c.imported !== c.erp_now && !c.missing_in_erp;
  return {
    checked,
    changed: n(priced),
    up: n((c) => c.imported !== null && c.erp_now !== null && c.erp_now > c.imported),
    down: n((c) => c.imported !== null && c.erp_now !== null && c.erp_now < c.imported),
    now_priced: n((c) => c.imported === null && c.erp_now !== null),
    now_unpriced: n((c) => !c.missing_in_erp && c.imported !== null && c.erp_now === null),
    missing_in_erp: n((c) => c.missing_in_erp),
    inactive_in_erp: n((c) => c.inactive_in_erp),
  };
}
