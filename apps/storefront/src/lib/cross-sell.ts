import type { StockState } from "@technova/ui";

/** How many cards the cart row shows (Figma 198:6827). */
export const CROSS_SELL_LIMIT = 3;

export interface CrossSellCategory {
  id: string;
  /** Set when the line's category is a child, so the parent is searched too. */
  parentId?: string | null;
}

export interface CrossSellCandidate {
  id: string;
  /** null = call for price, or no price: not offered. */
  price: number | null;
  /** null = the backend sent no stock state. */
  stock: StockState | null;
}

/**
 * Categories to search: each cart line's own categories, plus a category's parent when the
 * line sits in a child. There is no order history, so this is the whole rule (issue 912).
 */
export function crossSellCategoryIds(
  lines: readonly { categories: readonly CrossSellCategory[] }[],
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const line of lines) {
    for (const category of line.categories) {
      add(category.id);
      add(category.parentId);
    }
  }
  return ids;
}

const SELLABLE = new Set<StockState>(["in_stock", "low_stock"]);

/**
 * In-stock, priced products that are not already in the cart, at most `limit`, in the order
 * given. Out of stock, unknown stock and call-for-price products are left out. An empty result
 * means the row is not rendered.
 */
export function pickCrossSell<T extends CrossSellCandidate>(
  candidates: readonly T[],
  inCart: ReadonlySet<string>,
  limit = CROSS_SELL_LIMIT,
): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (out.length >= limit) break;
    if (!candidate.id || seen.has(candidate.id) || inCart.has(candidate.id)) continue;
    if (candidate.price === null || !Number.isFinite(candidate.price)) continue;
    if (!candidate.stock || !SELLABLE.has(candidate.stock)) continue;
    seen.add(candidate.id);
    out.push(candidate);
  }
  return out;
}
