import "server-only";
import { banglaQuery } from "@technova/clients/bangla-search";
import { unstable_cache } from "next/cache";
import { applyFacetedListing, applyListing, type ListingState } from "./catalog/listing.ts";
import type { HeroPick } from "./catalog/hero.ts";
import {
  CATEGORY_FACET,
  facetQueries,
  heroPickQueries,
  indexHeroPick,
  NO_FILTERS,
  PRICE_FACET,
  priceBounds,
  searchBody,
  STOCK_FACET,
  toIndexResult,
  type IndexDoc,
  type IndexQuery,
  type IndexResult,
  type ListingFilters,
} from "./catalog/meili.ts";
import { toCardProduct, type CardProduct, type ProductRecord } from "./catalog/products.ts";
import { rankMatches } from "./catalog/search-rank.ts";
import { listProducts, searchProductsByText } from "./data/products.ts";
import { getOutOfStockMode } from "./data/settings.ts";
import { SAFETY_REVALIDATE_SECONDS } from "./data/store.ts";
import { lastGood } from "./data/last-good.ts";
import { tags } from "./data/tags.ts";
import { serverEnv } from "./env.ts";

// Search and category listings (ADR 0007, modules-and-apis §2.1): the storefront server queries
// the Meilisearch `products` index directly with the search-only key (never sent to browsers).
// If Meilisearch is not configured or fails, both fall back to the Medusa Store API: core `q`
// for search, the whole category for listings, sorted and paged in the app. A category listing
// then still has its brand and price filters, counted in the app; spec facets need the index.

/** Longest query sent to the index or the backend. */
export const MAX_QUERY = 100;
/** Search fallback: matches loaded per query for in-app sorting. */
const MAX_MATCHES = 200;
/** Category fallback: products per Store API call while loading a whole category. */
const PAGE = 200;
const TIMEOUT_MS = 3000;

export interface ListingResult extends IndexResult {
  /**
   * false = Medusa fallback. Search and brand pages then have no facets and apply "in stock"
   * only; a category listing has brand and price (`listCategory`), never the spec facets.
   */
  indexed: boolean;
  /**
   * The index is set up but gives no answer now (issue 1996). The fallback finds less than it does
   * and leaves filters out, so the page says so instead of "no products".
   */
  indexDown?: boolean;
}

export interface SearchResult extends ListingResult {
  /**
   * Store API fallback only: ids of the categories the matches are assigned to, whichever
   * category is picked. The index gives counts per category instead (`facets`).
   */
  categoryIds?: string[];
}

/** The trimmed query from `?q=` in composed Unicode, as the index holds text; "" = no search yet. */
export function parseQuery(raw: string | string[] | undefined): string {
  const q = Array.isArray(raw) ? raw[0] : raw;
  return (q ?? "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
}

let warnedNoIndex = false;

/** Whether the shop has an index: then a missing answer means it is away. */
const hasIndex = () => {
  const { MEILISEARCH_HOST: host, MEILISEARCH_SEARCH_KEY: key } = serverEnv();
  return !!host && !!key;
};

/**
 * One index query, or null when Meilisearch is not configured or fails (logged). `cached`: the
 * clean URL of a cached page (one entry per page, tag `listing`, issue 1274).
 *
 * Bangla words are asked as they are indexed (issue 1714); only here, because the fallback and
 * the page need the typed text. If that finds nothing, the typed text is asked once: an index
 * from before the number synonyms (between a deploy and its re-index) still answers it.
 *
 * Several words that still find nothing are asked one last time with the least known word left
 * out (issue 2104, `relaxed`): one word the shop does not have must not empty the search. All
 * requests share one time limit.
 */
async function queryIndex(asked: IndexQuery, cached = false): Promise<IndexResult | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const q = asked.q && banglaQuery(asked.q);
  let result = await askIndex({ ...asked, q }, cached, signal);
  if (result?.total === 0 && q !== asked.q) result = await askIndex(asked, cached, signal);
  if (result?.total === 0 && q && /\s/.test(q)) {
    result = await askIndex({ ...asked, q, relaxed: true }, cached, signal);
  }
  return result;
}

async function askIndex(
  query: IndexQuery,
  cached: boolean,
  signal: AbortSignal,
): Promise<IndexResult | null> {
  const {
    MEILISEARCH_HOST: host,
    MEILISEARCH_SEARCH_KEY: key,
    MEILISEARCH_INDEX: indexUid,
  } = serverEnv();
  if (!host || !key) {
    // Without the index, listings have no spec facets and search has no filters (issue 887).
    if (!warnedNoIndex) {
      warnedNoIndex = true;
      console.warn(
        "MEILISEARCH_HOST or MEILISEARCH_SEARCH_KEY is not set: listings and search use the " +
          "Store API fallback, without spec filters",
      );
    }
    return null;
  }
  try {
    // Main query + one facet-only query per applied facet group (disjunctive counts).
    const extra = facetQueries(query);
    const queries = [searchBody(query), ...extra.map((e) => e.body)].map((q) => ({
      indexUid,
      ...q,
    }));
    const res = await fetch(`${host.replace(/\/$/, "")}/multi-search`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ queries }),
      // Free text and filter combinations must not grow the data cache.
      ...(cached
        ? {
            cache: "force-cache" as const,
            next: { tags: [tags.listing], revalidate: SAFETY_REVALIDATE_SECONDS },
          }
        : { cache: "no-store" as const }),
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const { results } = (await res.json()) as { results: Parameters<typeof toIndexResult>[0][] };
    const result = toIndexResult(results[0]!, query.state);
    extra.forEach((e, i) => {
      const counts = results[i + 1]?.facetDistribution?.[e.facet];
      if (counts) result.facets[e.facet] = counts;
      if (e.facet === CATEGORY_FACET && typeof results[i + 1]?.totalHits === "number") {
        result.allTotal = results[i + 1]!.totalHits!;
      }
      if (e.facet === PRICE_FACET) {
        result.priceBounds = priceBounds(results[i + 1]?.facetStats?.[PRICE_FACET]);
      }
    });
    return result;
  } catch (err) {
    console.error("meilisearch query failed, using the Store API fallback", err);
    return null;
  }
}

/**
 * The home page's pick for each category, by handle: the lowest price a shopper can pay now
 * ("Starting ৳X") and a product photo. One /multi-search for all of them; before, each category
 * was a Store API product list of its own (up to 300 full products), read again after every stock
 * or price change (issue 1582). A category the index has no product of is left out. null when Meilisearch is not configured or fails: the page then
 * scans the Store API. Cached like listings (tag `listing`), so the home page stays static.
 */
export async function indexHeroPicks(
  handles: readonly string[],
): Promise<Map<string, HeroPick> | null> {
  const {
    MEILISEARCH_HOST: host,
    MEILISEARCH_SEARCH_KEY: key,
    MEILISEARCH_INDEX: indexUid,
  } = serverEnv();
  if (!host || !key || !handles.length) return null;
  try {
    const res = await fetch(`${host.replace(/\/$/, "")}/multi-search`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ queries: heroPickQueries(handles, indexUid) }),
      cache: "force-cache",
      next: { tags: [tags.listing], revalidate: SAFETY_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const { results } = (await res.json()) as { results: { hits: IndexDoc[] }[] };
    return new Map(
      handles.flatMap((h, i): [string, HeroPick][] => {
        const any = results[2 * i + 1]?.hits ?? [];
        return any.length ? [[h, indexHeroPick(results[2 * i]?.hits ?? [], any)]] : [];
      }),
    );
  } catch (err) {
    console.error("meilisearch home picks query failed, using the Store API scan", err);
    return null;
  }
}

/**
 * /search results: Meilisearch with brand facets, else Medusa core `q`. `category` (the header's
 * category select or a category tab) keeps the results to that category and the ones below it:
 * by handle in the index, by `ids` (the category and its descendants) in the fallback.
 */
export async function searchProducts(
  q: string,
  state: ListingState,
  filters: ListingFilters = NO_FILTERS,
  category?: { handle: string; ids: readonly string[] },
): Promise<SearchResult> {
  // Search never hides sold-out products (issue 817): with `hide` they are listed last.
  const mode = (await getOutOfStockMode()) === "natural" ? "natural" : "last";
  const hit = await queryIndex({
    q,
    state,
    filters,
    facets: ["brand_handle", STOCK_FACET, PRICE_FACET, CATEGORY_FACET],
    outOfStock: mode,
    ...(category ? { category: category.handle } : {}),
  });
  if (hit) return { ...hit, indexed: true };
  // With a category picked, the tabs still need the matches in every category.
  const [products, everywhere] = await Promise.all([
    searchProductsByText(q, MAX_MATCHES, category?.ids),
    category ? searchProductsByText(q, MAX_MATCHES) : null,
  ]);
  // Core `q` matches inside words and has no relevance order: ranked here like the index.
  const ranked = rankFallback(products, q);
  const shown = rankFallback(everywhere ?? products, q).filter(
    (p) => !state.inStock || toCardProduct(p).stock !== "out_of_stock",
  );
  return {
    ...applyListing(ranked.map(toCardProduct), state, mode),
    facets: {},
    priceBounds: null,
    indexed: false,
    indexDown: hasIndex(),
    categoryIds: [...new Set(shown.flatMap((p) => (p.categories ?? []).map((c) => c.id)))],
  };
}

type TextMatch = Awaited<ReturnType<typeof searchProductsByText>>[number];

/** The Store API's text matches in the index's relevance order (lib/catalog/search-rank.ts). */
function rankFallback(products: readonly TextMatch[], q: string): TextMatch[] {
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return rankMatches(products, q, (p) => {
    const card = toCardProduct(p);
    return {
      title: p.title ?? "",
      model: text(p.metadata?.model_number),
      categoryNames: (p.categories ?? []).flatMap((c) =>
        [c.name, text(c.metadata?.name_bn)].filter((n): n is string => !!n),
      ),
      inStock: card.stock !== "out_of_stock",
      hasPhoto: card.image !== null,
      hasPrice: card.price !== null,
    };
  });
}

/** The stored spec value as the filter page writes it (`4`, `poe`, `true`). */
function attributeValues(product: ProductRecord, key: string): string[] {
  const out: string[] = [];
  for (const row of product.attribute_values ?? []) {
    if (row.attribute?.key !== key) continue;
    if (row.value_list?.length) out.push(...row.value_list.map(String));
    else if (row.value_text) out.push(row.value_text);
    else if (row.value_bool !== null && row.value_bool !== undefined) {
      out.push(row.value_bool ? "true" : "false");
    } else if (row.value_number !== null && row.value_number !== undefined) {
      const n = Number(row.value_number);
      if (Number.isFinite(n)) out.push(String(n));
    }
  }
  return out;
}

/**
 * Fallback: every product of the categories (all products without them), one brand if given.
 * `withBrand` also reads each product's brand handle (a brand filter asks for it anyway).
 * `attribute` keeps only products with that spec value, for an attribute landing page when the
 * index is down (spec facets are otherwise not applied here).
 */
async function loadProducts(
  categoryIds?: string[],
  brand?: string,
  withBrand = !!brand,
  noStore = false,
  attribute?: { key: string; value: string },
): Promise<ProductRecord[]> {
  const all: ProductRecord[] = [];
  for (let offset = 0, seen = 0; ; offset += PAGE) {
    const { products, count } = await listProducts({
      ...(categoryIds ? { categoryIds } : {}),
      limit: PAGE,
      offset,
      withBrand,
      withAttributes: !!attribute,
      noStore,
    });
    seen += products.length;
    const page: ProductRecord[] = products;
    const branded = brand ? page.filter((p) => p.brand?.handle === brand) : page;
    all.push(
      ...(attribute
        ? branded.filter((p) => attributeValues(p, attribute.key).includes(attribute.value))
        : branded),
    );
    if (!products.length || seen >= count) return all;
  }
}

/**
 * A category listing (#146, #156): Meilisearch filtered on `category_handles` (children included,
 * the index stores ancestors), facets for brand and the category's spec attributes; else the
 * whole category from Medusa (`categoryIds` = the category and every category below it), with
 * the brand and price filters applied and counted in the app (`applyFacetedListing`).
 */
export async function listCategory(input: {
  handle: string;
  categoryIds: string[];
  state: ListingState;
  filters: ListingFilters;
  attrKeys: readonly string[];
  numericAttrs: ReadonlySet<string>;
  /** Filter landing page (lib/catalog/filter-pages.ts): this brand only, in the fallback too. */
  brand?: string;
  /** Attribute landing page: this one spec value, in the fallback too. */
  attribute?: { key: string; value: string };
  /** A cached page's own listing (no query string): the index answer is cached too (issue 1274). */
  cached?: boolean;
  /**
   * Price lists (the price-list page and a category's price table) keep every product whatever
   * the shop's out-of-stock order (issue 817): sold-out products after the rest, as before.
   */
  priceList?: boolean;
}): Promise<ListingResult> {
  const filters = input.brand ? { ...input.filters, brands: [input.brand] } : input.filters;
  const mode = input.priceList ? "last" : await getOutOfStockMode();
  const hit = await queryIndex(
    {
      state: input.state,
      outOfStock: mode,
      category: input.handle,
      filters,
      numericAttrs: input.numericAttrs,
      facets: [
        "brand_handle",
        STOCK_FACET,
        PRICE_FACET,
        ...input.attrKeys.map((k) => `attrs.${k}`),
      ],
    },
    input.cached,
  );
  if (hit) return { ...hit, indexed: true };
  const products = await loadProducts(input.categoryIds, undefined, true, false, input.attribute);
  return {
    ...applyFacetedListing(
      products.map((p) => ({ card: toCardProduct(p), brand: p.brand?.handle })),
      input.state,
      filters,
      mode,
    ),
    indexed: false,
    indexDown: hasIndex(),
  };
}

/**
 * Every product of the categories as a card, with its brand handle, from the Store API (cached,
 * tag `listing`): the price list's price range and lowest-price picks need the whole category,
 * which a paged index query does not give. A page of 200 full products is over the data cache's
 * 2 MB limit (each product's metadata carries its copy), so the pages are read uncached and only
 * the cards are cached: before, every price-list render read the whole category again (issue 1306).
 */
const cachedCategoryCards = unstable_cache(
  async (categoryIds: string[]): Promise<{ card: CardProduct; brand: string | null }[]> => {
    const products = await loadProducts(categoryIds, undefined, true, true);
    return products.map((p) => ({ card: toCardProduct(p), brand: p.brand?.handle ?? null }));
  },
  ["category-cards"],
  { tags: [tags.listing], revalidate: SAFETY_REVALIDATE_SECONDS },
);
export const listCategoryCards = (categoryIds: string[]) =>
  lastGood(`category-cards ${categoryIds.join()}`, () => cachedCategoryCards(categoryIds));

/** A brand page (/brand/{handle}): every product of the brand, from the index or Medusa. */
export async function listBrand(
  handle: string,
  state: ListingState,
  cached = false,
): Promise<ListingResult> {
  const mode = await getOutOfStockMode();
  const hit = await queryIndex(
    { state, filters: { brands: [handle], attrs: {} }, facets: [], outOfStock: mode },
    cached,
  );
  if (hit) return { ...hit, indexed: true };
  const products = await loadProducts(undefined, handle);
  return {
    ...applyListing(products.map(toCardProduct), state, mode),
    facets: {},
    priceBounds: null,
    indexed: false,
    indexDown: hasIndex(),
  };
}
