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
  /** `metadata.seo_noindex` (no photo, unchecked data): not offered, as on the home rows. */
  noindex: boolean;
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

function qualifies(candidate: CrossSellCandidate): boolean {
  if (!candidate.id || candidate.noindex) return false;
  if (candidate.price === null || !Number.isFinite(candidate.price)) return false;
  return !!candidate.stock && SELLABLE.has(candidate.stock);
}

/**
 * At most `limit` in-stock, priced, indexable products that are not already in the cart. Out of
 * stock, unknown stock, call-for-price and noindex products are left out. `pools` is one list
 * per cart category: each pool gives its next qualifying product in turn, so one category
 * cannot crowd out the others and a pool that starts with unsellable products still counts.
 * An empty result means the row is not rendered.
 */
export function pickCrossSell<T extends CrossSellCandidate>(
  pools: readonly (readonly T[])[],
  inCart: ReadonlySet<string>,
  limit = CROSS_SELL_LIMIT,
): T[] {
  const out: T[] = [];
  const seen = new Set(inCart);
  const queues = pools.map((pool) => pool.filter(qualifies));
  const next = queues.map(() => 0);
  for (let added = true; added && out.length < limit;) {
    added = false;
    for (const [q, queue] of queues.entries()) {
      if (out.length >= limit) break;
      while (next[q]! < queue.length) {
        const candidate = queue[next[q]!++]!;
        if (seen.has(candidate.id)) continue;
        seen.add(candidate.id);
        out.push(candidate);
        added = true;
        break;
      }
    }
  }
  return out;
}
