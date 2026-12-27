import type { HeroPick } from "./hero.ts";
import type { ListingState, OutOfStockMode } from "./listing.ts";
import { productStock, type ApiStockState, type CardProduct } from "./products.ts";

// Meilisearch `products` index queries (modules-and-apis §2.1, set 3 Dec). Pure: builds the
// request body and maps hits; lib/search.ts sends it server side with the search-only key.

/** Applied filters from the URL (already allowlisted by lib/catalog/filters.ts). */
export interface ListingFilters {
  /** `brand_handle` values. */
  brands: string[];
  /** `attrs.<key>` values per attribute key (keys come from the facet definitions). */
  attrs: Record<string, string[]>;
  /** Price range in whole taka (`price_min` / `price_max`); either end may be open. */
  price?: { min?: number; max?: number };
}

export const NO_FILTERS: ListingFilters = { brands: [], attrs: {} };

/** The index document fields the listing reads (never cost or stock counts: not indexed). */
export interface IndexDoc {
  id: string;
  handle: string;
  title: string;
  /** The Bangla name (issue 1714). Missing: none written, or indexed before the field existed. */
  title_bn?: string;
  thumbnail?: string | null;
  price?: number | null;
  call_for_price?: boolean;
  stock_state?: ApiStockState;
  /** `YYYY-MM-DD` while out of stock with a restock expected; kept until the next reindex. */
  expected_date?: string;
  seo_noindex?: boolean;
  /** Missing in documents indexed before the field existed: no unit until the next reindex. */
  per_metre?: boolean;
  /** The least the card's variant sells and its step (issue 840). Missing: 1. */
  min_quantity?: number;
  quantity_step?: number;
  /** Warranty in months; missing or null (none, or indexed before the field): no warranty text. */
  warranty_months?: number | null;
  /** The card's spec lines, ready to show. Missing before the next reindex: no spec lines. */
  key_specs?: string[];
  /** Former price while on sale (above `price`). Missing: no strike-through (or before the next reindex). */
  compare_at?: number;
  /** `metadata.needs_photo`: the card shows the placeholder. Missing: the thumbnail shows. */
  needs_photo?: boolean;
  /** Only for a product with exactly one variant. Missing: Add to Cart looks the variant up. */
  variant_id?: string;
  /** Several variants: "Choose Options". Missing before the next reindex: Add to Cart as before. */
  has_options?: boolean;
  /** Missing in documents indexed before the field existed: Notify me shows until the next reindex. */
  discontinued?: boolean;
  created_at?: number;
}

const FIELDS = [
  "id",
  "handle",
  "title",
  "title_bn",
  "thumbnail",
  "price",
  "compare_at",
  "needs_photo",
  "call_for_price",
  "stock_state",
  "expected_date",
  "seo_noindex",
  "per_metre",
  "min_quantity",
  "quantity_step",
  "warranty_months",
  "key_specs",
  "variant_id",
  "has_options",
  "discontinued",
  "created_at",
] as const satisfies readonly (keyof IndexDoc)[];

/**
 * Caller sorts from §2.1; `recommended` is relevance (stock_rank is already a ranking rule).
 * Price and newest are one order across in-stock and low-stock products (both can be bought),
 * with out of stock last (issue 797).
 */
const SORTS: Record<ListingState["sort"], string[] | undefined> = {
  recommended: undefined,
  price_asc: ["in_stock:desc", "price:asc"],
  price_desc: ["in_stock:desc", "price:desc"],
  newest: ["in_stock:desc", "created_at:desc"],
};

/** Attribute keys are safe identifiers only; anything else never reaches a filter. */
export const ATTR_KEY = /^[a-z0-9_]+$/;

/** A filter value in double quotes, with `"` and `\` escaped (§2.1). */
export function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Asked as a facet only for `facetStats.price` (the price slider's ends, §2.1). */
export const PRICE_FACET = "price";
/** Results per category, for the search page's category tabs (T-04 198:4935). */
export const CATEGORY_FACET = "category_handles";
/** "In Stock (n)" in the Availability group: `facetDistribution.in_stock.true`. */
export const STOCK_FACET = "in_stock";

export interface PriceBounds {
  min: number;
  max: number;
  step: number;
}

/**
 * The price slider's ends from `facetStats.price`, widened to whole steps so both ends can be
 * reached; null when there is no range to choose from (no priced product, or one price).
 */
export function priceBounds(stats: { min: number; max: number } | undefined): PriceBounds | null {
  if (!stats || !(stats.max > stats.min)) return null;
  const span = stats.max - stats.min;
  const step = span > 5000 ? 100 : span > 500 ? 10 : 1;
  return {
    min: Math.floor(stats.min / step) * step,
    max: Math.ceil(stats.max / step) * step,
    step,
  };
}

export interface IndexQuery {
  q?: string;
  state: ListingState;
  /** Category page: products in this category or any of its children (`category_handles`). */
  category?: string;
  filters: ListingFilters;
  /** Attributes whose values are numbers (from the facet definitions): compared unquoted. */
  numericAttrs?: ReadonlySet<string>;
  facets: string[];
  /**
   * The shop's out-of-stock order (issue 817). `hide` leaves sold-out products out of the hits
   * and every count; `natural` drops the in-stock step from the price and newest sorts (the
   * recommended order follows the index's ranking rules, which the backend sets to match).
   */
  outOfStock?: OutOfStockMode;
  /**
   * The second try of a search that found nothing (issue 2104): Meilisearch then leaves out the
   * word it knows least, wherever it stands. Its own rule only leaves out words from the end, so
   * one unknown word at the start ("অজানা ক্যামেরা") empties a search that has products.
   */
  relaxed?: boolean;
}

/** Body for `POST /indexes/products/search`. Filters are ANDed; values within one are ORed. */
export function searchBody({
  q,
  state,
  category,
  filters,
  numericAttrs,
  facets,
  outOfStock = "last",
  relaxed,
}: IndexQuery) {
  const filter: string[] = [];
  if (state.inStock || outOfStock === "hide") filter.push("in_stock = true");
  if (category) filter.push(`category_handles = ${quote(category)}`);
  if (filters.brands.length) {
    filter.push(`brand_handle IN [${filters.brands.map(quote).join(", ")}]`);
  }
  for (const [key, values] of Object.entries(filters.attrs)) {
    if (!ATTR_KEY.test(key) || !values.length) continue;
    const numeric = numericAttrs?.has(key);
    const list = numeric ? values.filter((v) => /^-?\d+(\.\d+)?$/.test(v)) : values.map(quote);
    if (list.length) filter.push(`attrs.${key} IN [${list.join(", ")}]`);
  }
  if (filters.price?.min !== undefined) filter.push(`price >= ${filters.price.min}`);
  if (filters.price?.max !== undefined) filter.push(`price <= ${filters.price.max}`);
  const sort =
    outOfStock === "natural"
      ? SORTS[state.sort]?.filter((x) => x !== "in_stock:desc")
      : SORTS[state.sort];
  return {
    q: q ?? "",
    page: state.page,
    hitsPerPage: state.limit,
    attributesToRetrieve: [...FIELDS],
    ...(filter.length ? { filter } : {}),
    ...(sort ? { sort } : {}),
    ...(facets.length ? { facets } : {}),
    ...(relaxed ? { matchingStrategy: "frequency" } : {}),
  };
}

/**
 * Disjunctive faceting: for each facet group with an applied value, the same query without that
 * group's own filter, asking only for that facet. Its counts replace the main query's, so the
 * other brands (or values) stay selectable after one is checked. Sent with the main query in one
 * `POST /multi-search`.
 */
export function facetQueries(query: IndexQuery) {
  const { filters } = query;
  const out: { facet: string; body: Record<string, unknown> }[] = [];
  const minimal = (facet: string, f: ListingFilters) => ({
    facet,
    body: { ...searchBody({ ...query, filters: f, facets: [facet] }), hitsPerPage: 0, page: 1 },
  });
  if (filters.brands.length && query.facets.includes("brand_handle")) {
    out.push(minimal("brand_handle", { ...filters, brands: [] }));
  }
  for (const key of Object.keys(filters.attrs)) {
    const facet = `attrs.${key}`;
    if (!query.facets.includes(facet)) continue;
    const attrs = { ...filters.attrs };
    delete attrs[key];
    out.push(minimal(facet, { ...filters, attrs }));
  }
  // The category tabs count every category, whichever one is picked.
  if (query.category && query.facets.includes(CATEGORY_FACET)) {
    const all: IndexQuery = {
      state: query.state,
      filters,
      facets: [CATEGORY_FACET],
      ...(query.q !== undefined ? { q: query.q } : {}),
      ...(query.numericAttrs ? { numericAttrs: query.numericAttrs } : {}),
      ...(query.relaxed ? { relaxed: true } : {}),
    };
    out.push({ facet: CATEGORY_FACET, body: { ...searchBody(all), hitsPerPage: 0, page: 1 } });
  }
  // The slider's ends are the range without the price filter itself.
  if (filters.price && query.facets.includes(PRICE_FACET)) {
    out.push(minimal(PRICE_FACET, { brands: filters.brands, attrs: filters.attrs }));
  }
  return out;
}

/** The photo a card shows, or null (`needs_photo`, or no thumbnail). */
const hitPhoto = (d: Pick<IndexDoc, "thumbnail" | "needs_photo">): string | null =>
  d.needs_photo === true || !d.thumbnail ? null : d.thumbnail;

export function hitToCard(d: IndexDoc): CardProduct {
  const { stock, quantity, expectedDate } = productStock(d);
  const price = d.call_for_price || typeof d.price !== "number" ? null : d.price;
  return {
    id: d.id,
    ...(d.variant_id ? { variantId: d.variant_id } : {}),
    ...(d.has_options === true ? { hasOptions: true } : {}),
    path: `/${d.handle}`,
    title: d.title,
    ...(d.title_bn ? { titleBn: d.title_bn } : {}),
    image: hitPhoto(d),
    price,
    ...(price !== null && typeof d.compare_at === "number" && d.compare_at > price
      ? { compareAt: d.compare_at }
      : {}),
    stock,
    ...(quantity !== undefined ? { quantity } : {}),
    ...(expectedDate ? { expectedDate } : {}),
    specs: Array.isArray(d.key_specs) ? d.key_specs.slice(0, 3) : [],
    noindex: d.seo_noindex === true,
    perMetre: d.per_metre === true,
    ...(Number(d.min_quantity) > 1 ? { minQuantity: Number(d.min_quantity) } : {}),
    ...(Number(d.quantity_step) > 1 ? { quantityStep: Number(d.quantity_step) } : {}),
    ...(Number(d.warranty_months) > 0 ? { warranty: true } : {}),
    featured: false,
    ...(d.discontinued === true ? { discontinued: true } : {}),
    createdAt: d.created_at ? new Date(d.created_at * 1000).toISOString() : "",
  };
}

export interface IndexResult {
  items: CardProduct[];
  total: number;
  totalPages: number;
  from: number;
  /** facetDistribution: facet → value → count. */
  facets: Record<string, Record<string, number>>;
  /** The price slider's ends; null when the index gave no price range. */
  priceBounds: PriceBounds | null;
  /** Search with a category picked: the number of results in every category ("All (n)"). */
  allTotal?: number;
}

/** Response of a page-based search (`page` + `hitsPerPage` give exact `totalHits`). */
export function toIndexResult(
  res: {
    hits: IndexDoc[];
    totalHits?: number;
    totalPages?: number;
    facetDistribution?: Record<string, Record<string, number>>;
    facetStats?: Record<string, { min: number; max: number }>;
  },
  state: ListingState,
): IndexResult {
  const total = res.totalHits ?? res.hits.length;
  return {
    items: res.hits.map(hitToCard),
    total,
    totalPages: Math.max(1, res.totalPages ?? Math.ceil(total / state.limit)),
    from: (state.page - 1) * state.limit + 1,
    facets: res.facetDistribution ?? {},
    priceBounds: priceBounds(res.facetStats?.[PRICE_FACET]),
  };
}

/** Hits read per query: neither per-metre products nor missing photos are filterable. */
export const HERO_PICK_HITS = 10;

/**
 * Home page category picks (issues 879, 1582), two queries per category, in this order: the
 * cheapest products a shopper can buy now (in stock, with a price), for the price and the photo;
 * then the category in the index's own order, for a photo when none of those has one. That order
 * is by stock before photo, so both can miss a photo the category has: the page then scans that
 * category (`pickOrScan`). Index fields: modules-and-apis §2.1.
 */
export function heroPickQueries(handles: readonly string[], indexUid: string) {
  return handles.flatMap((h) => {
    const category = `category_handles = ${quote(h)}`;
    const base = { indexUid, q: "", hitsPerPage: HERO_PICK_HITS };
    return [
      {
        ...base,
        filter: [category, "in_stock = true", "call_for_price = false"],
        sort: ["price:asc"],
        attributesToRetrieve: ["price", "per_metre", "thumbnail", "needs_photo"],
      },
      { ...base, filter: [category], attributesToRetrieve: ["thumbnail", "needs_photo"] },
    ];
  });
}

type PickHit = Pick<IndexDoc, "price" | "per_metre" | "thumbnail" | "needs_photo">;

/**
 * One category's pick from its two queries' hits, by the same rule as `heroPick`. Products sold by
 * the metre are skipped (a per-metre price would understate every other product); no price when no
 * other product qualifies.
 */
export function indexHeroPick(cheapest: readonly PickHit[], any: readonly PickHit[]): HeroPick {
  const buyable = cheapest.filter((h) => !h.per_metre && typeof h.price === "number");
  return {
    from: buyable[0]?.price ?? null,
    photo: [...buyable, ...any].find((h) => hitPhoto(h))?.thumbnail ?? null,
  };
}
