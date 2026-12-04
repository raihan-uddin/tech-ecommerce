import { inStockFirst, type CardProduct } from "./products.ts";

// Category listing state from the URL. Only allowlisted keys and values are read; anything else
// in the query string is ignored and never echoed back into links (technical-seo-spec §5).

export const SORTS = ["recommended", "price_asc", "price_desc", "newest"] as const;
export type Sort = (typeof SORTS)[number];
export const LIMITS = [20, 40, 60] as const;
export type Limit = (typeof LIMITS)[number];
/** Grid of cards, or one product per row (the toolbar's toggle, Figma 198:2026). */
export const VIEWS = ["grid", "list"] as const;
export type View = (typeof VIEWS)[number];

export interface ListingState {
  page: number;
  sort: Sort;
  limit: Limit;
  /** Filter: in-stock products only (`?in_stock=1`). Filters make the page noindex. */
  inStock: boolean;
  /** `?view=list`: the same products and the same canonical URL, laid out as rows. */
  view: View;
}

export const DEFAULT_STATE: ListingState = {
  page: 1,
  sort: "recommended",
  limit: 20,
  inStock: false,
  view: "grid",
};

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The listing state, or null for an invalid page number (the page answers 404). */
export function parseListing(params: Params): ListingState | null {
  const rawPage = one(params.page);
  let page = 1;
  if (rawPage !== undefined) {
    if (!/^[1-9]\d{0,5}$/.test(rawPage)) return null;
    page = Number(rawPage);
  }
  const sort = SORTS.find((s) => s === one(params.sort)) ?? DEFAULT_STATE.sort;
  const limit = LIMITS.find((l) => String(l) === one(params.limit)) ?? DEFAULT_STATE.limit;
  const view = VIEWS.find((v) => v === one(params.view)) ?? DEFAULT_STATE.view;
  return { page, sort, limit, inStock: one(params.in_stock) === "1", view };
}

/** Query string of the non-default sort, limit and filter (no page), for links that keep them. */
export function listingQuery(
  s: Pick<ListingState, "sort" | "limit" | "inStock"> & Partial<Pick<ListingState, "view">>,
): string {
  const q = new URLSearchParams();
  if (s.inStock) q.set("in_stock", "1");
  if (s.sort !== DEFAULT_STATE.sort) q.set("sort", s.sort);
  if (s.limit !== DEFAULT_STATE.limit) q.set("limit", String(s.limit));
  if (s.view && s.view !== DEFAULT_STATE.view) q.set("view", s.view);
  return q.toString();
}

/**
 * Indexing (technical-seo-spec §3, §5): a page is self-canonical including `?page=n`; sort and
 * limit are canonical to the unsorted URL; any filter makes the page `noindex,follow`.
 */
export function listingSeo(s: ListingState): { canonicalQuery: string; noindex: boolean } {
  return { canonicalQuery: s.page > 1 ? `page=${s.page}` : "", noindex: s.inStock };
}

const byPrice = (dir: 1 | -1) => (a: CardProduct, b: CardProduct) => {
  // Call-for-price products go after priced ones in both directions.
  if (a.price === null || b.price === null)
    return a.price === null ? (b.price === null ? 0 : 1) : -1;
  return (a.price - b.price) * dir;
};

/** Filter and sort the whole category, then cut the page. Out of stock is always last. */
export function applyListing(all: readonly CardProduct[], s: ListingState) {
  let list = s.inStock ? all.filter((p) => p.stock !== "out_of_stock") : [...all];
  if (s.sort === "price_asc") list.sort(byPrice(1));
  if (s.sort === "price_desc") list.sort(byPrice(-1));
  if (s.sort === "newest") list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  list = inStockFirst(list);
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / s.limit));
  const start = (s.page - 1) * s.limit;
  return { items: list.slice(start, start + s.limit), total, totalPages, from: start + 1 };
}
