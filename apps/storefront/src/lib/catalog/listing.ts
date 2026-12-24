import { priceBounds, STOCK_FACET, type ListingFilters, type PriceBounds } from "./meili.ts";
import { inStockFirst, type CardProduct } from "./products.ts";

// Category listing state from the URL. Only allowlisted keys and values are read; anything else
// in the query string is ignored and never echoed back into links (technical-seo-spec §5).

export const SORTS = ["recommended", "price_asc", "price_desc", "newest"] as const;
export type Sort = (typeof SORTS)[number];
/** The most products one `?upto=N` restore fetches (upto x page size). */
export const MAX_RESTORE = 240;
export const LIMITS = [20, 40, 60] as const;
export type Limit = (typeof LIMITS)[number];
/** Grid of cards, or one product per row (the toolbar's toggle, Figma 198:2026). */
export const VIEWS = ["grid", "list"] as const;
export type View = (typeof VIEWS)[number];

export interface ListingState {
  page: number;
  /**
   * `?upto=N` (written by Load more): products of pages 1 to N in one list, so a refresh restores
   * everything loaded. 1 = just `page`. It is never a crawlable link (those are `?page=N`).
   */
  upto: number;
  sort: Sort;
  /** One of LIMITS, or a multiple of it in a restore window (see windowState). */
  limit: number;
  /** Filter: in-stock products only (`?in_stock=1`). Filters make the page noindex. */
  inStock: boolean;
  /** `?view=list`: the same products and the same canonical URL, laid out as rows. */
  view: View;
}

export const DEFAULT_STATE: ListingState = {
  page: 1,
  upto: 1,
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
  const limit: Limit = LIMITS.find((l) => String(l) === one(params.limit)) ?? LIMITS[0];
  const view = VIEWS.find((v) => v === one(params.view)) ?? DEFAULT_STATE.view;
  const rawUpto = one(params.upto);
  // One request never fetches more than MAX_RESTORE products: upto is clamped to fit.
  const asked = rawUpto && /^(?:[2-9]|10)$/.test(rawUpto) ? Number(rawUpto) : 1;
  const upto = Math.max(1, Math.min(asked, Math.floor(MAX_RESTORE / limit)));
  // `upto` always starts at page 1.
  return {
    page: upto > 1 ? 1 : page,
    upto,
    sort,
    limit,
    inStock: one(params.in_stock) === "1",
    view,
  };
}

/** The state to fetch: pages 1 to `upto` as one window. (The page size is then a multiple of 20.) */
export function windowState(s: ListingState): ListingState {
  return s.upto > 1 ? { ...s, limit: s.limit * s.upto } : s;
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

/** One text and its shorter forms, longest first (lib/seo-fit.ts). */
export type SeoTexts = readonly [string, ...string[]];

/**
 * Title and description of a paginated listing (seo-research §4.7, issue 547): page 1 as is;
 * from page 2 on "… – Page n" and "… (Page n)", so every self-canonical `?page=n` URL has its own
 * title and description. `label` is the page word in the page's language; digits stay Latin.
 * Each comes as its full text and the shorter ones after it (lib/seo-fit.ts): the page number is
 * on all of them, so it is never the part that is left out.
 */
export function pagedSeo(
  text: { titles: SeoTexts; descriptions: SeoTexts },
  page: number,
  label: string,
): { titles: SeoTexts; descriptions: SeoTexts } {
  if (page <= 1) return text;
  const each = (texts: SeoTexts, add: (text: string) => string): SeoTexts => [
    add(texts[0]),
    ...texts.slice(1).map(add),
  ];
  return {
    titles: each(text.titles, (title) => `${title} – ${label} ${page}`),
    descriptions: each(text.descriptions, (d) => `${d} (${label} ${page})`),
  };
}

const byPrice = (dir: 1 | -1) => (a: CardProduct, b: CardProduct) => {
  // Call-for-price products go after priced ones in both directions.
  if (a.price === null || b.price === null)
    return a.price === null ? (b.price === null ? 0 : 1) : -1;
  return (a.price - b.price) * dir;
};

/**
 * Where a listing puts sold-out products (admin Settings → Stock, issue 817): after the products
 * that can be bought (`last`, the default), where the sort puts them (`natural`), or left out
 * (`hide`). Search never hides them: there `hide` lists them last.
 */
export const OUT_OF_STOCK_MODES = ["last", "natural", "hide"] as const;
export type OutOfStockMode = (typeof OUT_OF_STOCK_MODES)[number];

/** The shop's mode from the storefront settings; anything unknown or missing is `last`. */
export function outOfStockMode(listing: { out_of_stock?: string } | undefined): OutOfStockMode {
  return OUT_OF_STOCK_MODES.find((m) => m === listing?.out_of_stock) ?? "last";
}

/**
 * The products a category or brand listing shows under `mode`: with `hide`, not the sold-out ones
 * (`stock_state` `out`). Every count that describes a listing (mega menu, brand index, home
 * category picks and tabs, Top Brands) is taken over these, so no link leads to an empty page.
 */
export function listedProducts<T extends { stock_state?: string | null }>(
  products: readonly T[],
  mode: OutOfStockMode,
): readonly T[] {
  return mode === "hide" ? products.filter((p) => p.stock_state !== "out") : products;
}

/** Filter and sort the whole category, then cut the page. Out of stock as `mode` says. */
export function applyListing(
  all: readonly CardProduct[],
  s: ListingState,
  mode: OutOfStockMode = "last",
) {
  let list =
    s.inStock || mode === "hide" ? all.filter((p) => p.stock !== "out_of_stock") : [...all];
  if (s.sort === "price_asc") list.sort(byPrice(1));
  if (s.sort === "price_desc") list.sort(byPrice(-1));
  if (s.sort === "newest") list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (mode === "last") list = inStockFirst(list);
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / s.limit));
  const start = (s.page - 1) * s.limit;
  return { items: list.slice(start, start + s.limit), total, totalPages, from: start + 1 };
}

/**
 * The Store API fallback's brand and price filters (no search index): the whole category is
 * loaded, so the brand counts, the price range and the in-stock count come from the products
 * themselves, with the index's rules. Brand counts ignore the brand filter and the price range
 * ignores the price filter (the other choices stay selectable); a price filter leaves out
 * call-for-price products. Spec facets need the index and are not applied here.
 */
export function applyFacetedListing(
  every: readonly { card: CardProduct; brand?: string | null | undefined }[],
  s: ListingState,
  filters: Pick<ListingFilters, "brands" | "price">,
  mode: OutOfStockMode = "last",
): ReturnType<typeof applyListing> & {
  facets: Record<string, Record<string, number>>;
  priceBounds: PriceBounds | null;
} {
  // Hidden products are not in the listing at all, so no count includes them (issue 817).
  const all = mode === "hide" ? every.filter((p) => p.card.stock !== "out_of_stock") : every;
  const { brands, price } = filters;
  const inBrand = (p: (typeof all)[number]) =>
    !brands.length || (!!p.brand && brands.includes(p.brand));
  const inPrice = ({ card }: (typeof all)[number]) =>
    !price ||
    (card.price !== null &&
      (price.min === undefined || card.price >= price.min) &&
      (price.max === undefined || card.price <= price.max));
  const available = s.inStock ? all.filter((p) => p.card.stock !== "out_of_stock") : all;
  const brandCounts: Record<string, number> = {};
  for (const p of available.filter(inPrice)) {
    if (p.brand) brandCounts[p.brand] = (brandCounts[p.brand] ?? 0) + 1;
  }
  const prices = available
    .filter(inBrand)
    .flatMap((p) => (p.card.price === null ? [] : [p.card.price]));
  const matching = all.filter((p) => inBrand(p) && inPrice(p));
  const inStock = matching.filter((p) => p.card.stock !== "out_of_stock").length;
  return {
    ...applyListing(
      matching.map((p) => p.card),
      s,
      mode,
    ),
    facets: {
      brand_handle: brandCounts,
      // As the index: a value nobody has is not in the distribution.
      ...(inStock ? { [STOCK_FACET]: { true: inStock } } : {}),
    },
    priceBounds: prices.length
      ? priceBounds({ min: Math.min(...prices), max: Math.max(...prices) })
      : null,
  };
}
