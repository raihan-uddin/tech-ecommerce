/** GET /store/products/:id/quantity-prices (backend, issue 905): what the cart charges per unit. */
export interface QuantityPriceRecord {
  variant_id: string;
  tiers: { min_quantity: number; max_quantity: number | null; amount: number }[];
}

export interface BulkTable {
  /** Quantity ranges, lowest first; `to` is null for the open-ended last one. */
  columns: { from: number; to: number | null }[];
  /** One row per variant with bulk prices; null where the variant has no price at that quantity. */
  rows: { variantId: string; amounts: (number | null)[] }[];
}

/**
 * The bulk pricing table (Figma 198:3602): a column for every quantity at which some variant's
 * unit price changes. Null when no variant has more than one price level.
 */
export function bulkTable(records: readonly QuantityPriceRecord[]): BulkTable | null {
  const tiered = records.filter((r) => r.tiers.length > 1);
  if (!tiered.length) return null;
  const starts = [...new Set(tiered.flatMap((r) => r.tiers.map((t) => t.min_quantity)))].sort(
    (a, b) => a - b,
  );
  return {
    columns: starts.map((from, i) => ({ from, to: starts[i + 1] ? starts[i + 1]! - 1 : null })),
    rows: tiered.map((r) => ({
      variantId: r.variant_id,
      amounts: starts.map(
        (from) => r.tiers.findLast((t) => t.min_quantity <= from)?.amount ?? null,
      ),
    })),
  };
}

/** "1–4", "50+"; a single quantity is just "5". */
export function quantityRange({ from, to }: BulkTable["columns"][number]): string {
  return to === null ? `${from}+` : to === from ? String(from) : `${from}–${to}`;
}
