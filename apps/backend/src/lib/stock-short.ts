import type { Shortage, StockLine } from "./cart-stock";

/**
 * Order metadata, written by the server only: what was missing when a paid order was placed (issue
 * 1820). Staff see the products; the customer only that something is being checked.
 */
export const STOCK_SHORT = "stock_short";
export type MissingProduct = { title: string; short: number };

/**
 * Order metadata, written by the server only: the missing stock is dealt with (issue 2169), since
 * when and by whom. `by` null: the products were packed. Then no one is reminded of it any more.
 */
export const STOCK_SHORT_SOLVED = "stock_short_solved";
export type StaffMark = { at: string; by: string | null };

/**
 * Order metadata, written by the server only: staff let this order take pieces that other orders
 * have reserved (issue 2169), since when and by whom.
 */
export const USE_RESERVED = "use_reserved_pieces";

/** What staff still have to deal with; empty when nothing was missing or it is solved. */
export const openStockShort = (metadata: Record<string, unknown> | null | undefined) =>
  metadata?.[STOCK_SHORT_SOLVED] ? [] : stockShortOf(metadata);

/** The missing pieces per product. */
export function missingProducts(
  shortages: Shortage<StockLine & { title?: string | null }>[],
): MissingProduct[] {
  const short = new Map<string, number>();
  for (const { line, wanted, available } of shortages) {
    const title = line.title ?? "";
    short.set(title, (short.get(title) ?? 0) + wanted - available);
  }
  return [...short].map(([title, n]) => ({ title, short: n }));
}

/** Did the checkout look? Then `stockShortOf` is its answer, also when that is empty. */
export const stockWasChecked = (metadata: Record<string, unknown> | null | undefined) =>
  Array.isArray(metadata?.[STOCK_SHORT]);

/** From an order's metadata; empty when nothing was missing. */
export function stockShortOf(metadata: Record<string, unknown> | null | undefined) {
  const v = metadata?.[STOCK_SHORT];
  return Array.isArray(v) ? (v as MissingProduct[]) : [];
}
