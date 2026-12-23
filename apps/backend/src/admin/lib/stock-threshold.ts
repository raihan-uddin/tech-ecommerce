// A product's own "low stock" level (issue 817), as the backend reads it (`productInStockMin`).

/** The saved level, or null when the product uses the shop's. */
export function productThreshold(metadata: Record<string, unknown> | null | undefined) {
  const v = metadata?.in_stock_min;
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1000 ? v : null;
}

/** The box's text: empty = the shop's level (null); else a whole number from 1 to 1000. */
export function thresholdText(text: string): { ok: boolean; value: number | null } {
  const s = text.trim();
  if (s === "") return { ok: true, value: null };
  if (!/^\d{1,4}$/.test(s)) return { ok: false, value: null };
  const n = Number(s);
  return n >= 1 && n <= 1000 ? { ok: true, value: n } : { ok: false, value: null };
}
