import { NextResponse, type NextRequest } from "next/server";
import type { Locale } from "next-intl";
import { routing } from "../../../../i18n/routing.ts";
import {
  buildCategoryTree,
  categoryProductCounts,
  href,
} from "../../../../lib/catalog/categories.ts";
import { DEFAULT_STATE } from "../../../../lib/catalog/listing.ts";
import { CATEGORY_FACET } from "../../../../lib/catalog/meili.ts";
import { inLocale } from "../../../../lib/catalog/products.ts";
import { listCategories } from "../../../../lib/data/categories.ts";
import { listBrands } from "../../../../lib/data/facets.ts";
import { listProductsForSitemap } from "../../../../lib/data/products.ts";
import { routes } from "../../../../lib/routes.ts";
import { searchProducts } from "../../../../lib/search.ts";
import { normaliseSuggestQuery } from "../../../../lib/suggest-query.ts";

// GET /api/search/suggest?q=…&locale=… (issue 876): what the header's search panel shows while
// the shopper types. The same search as the results page (the index with the server-side key,
// or the Store API fallback), so the browser never talks to the search engine itself: the first
// products, the number of results, the top-level categories and the brands that have results.
// Without a query (or one letter): the shop's biggest categories, as a starting point.

/** Fewer letters than this are not searched. */
const MIN_QUERY = 2;
const PRODUCTS = 4;
const CATEGORIES = 4;
const BRANDS = 4;
const POPULAR = 6;
// The same answer for everyone: nothing here reads a cookie, a header or a session, so the only
// thing that varies is the query string (`q`, `locale`). Issue 1275.
// Fresh for a minute, the same bound as a catalogue page (the answer shows prices). For ten
// minutes after that the edge answers at once with the copy it has and fetches a new one behind
// it, so a prefix somebody typed in the last ten minutes does not wait for the origin (issue
// 162): a price in a suggestion is at most eleven minutes old, once. No
// `s-maxage`: Cloudflare never serves stale when it is present, which made the old
// `stale-while-revalidate` a no-op at the edge.
const HEADERS = { "Cache-Control": "public, max-age=60, stale-while-revalidate=600" };

/** How long a computed answer is reused in this process, and how many are kept. */
const MEMO_MS = 10_000;
const MEMO_MAX = 200;
/** `searchMs`: the time the search itself took (the index, or the Store API fallback). */
interface Timed {
  body: SearchSuggestions;
  searchMs?: number;
}
const memo = new Map<string, { at: number; answer: Promise<Timed> }>();

/**
 * `Server-Timing` (issue 162): the time this handler took and, when it searched, the search
 * part, so a slow answer on the live shop can be told from a slow path to the server. A copy
 * from the edge cache carries the timing of the request that filled it. Durations only.
 */
function serverTiming(totalMs: number, answer: Timed, memoHit: boolean): string {
  const dur = (ms: number) => `dur=${ms.toFixed(1)}`;
  return [
    `total;${dur(totalMs)}`,
    ...(memoHit
      ? ["memo"]
      : answer.searchMs === undefined
        ? []
        : [`search;${dur(answer.searchMs)}`]),
  ].join(", ");
}

export interface SearchSuggestions {
  total: number;
  /**
   * `id`: for the compare page's "Add product…" (issue 193). `perMetre`: the price is per metre
   * (a cable sold by length, `metadata.unit = "m"`). `lang`: the language of `title`, Bangla only
   * on /bn for a product that has a Bangla name (issue 1714).
   */
  products: {
    id: string;
    title: string;
    lang: "en" | "bn";
    href: string;
    image: string | null;
    price: number | null;
    perMetre: boolean;
  }[];
  categories: { name: string; href: string; count: number }[];
  /** Brands with results and how many, linking to the results of that brand (index only). */
  brands: { name: string; href: string; count: number }[];
  /** No query yet: the categories with the most products, linking to their pages. */
  popular: { name: string; href: string }[];
}

const EMPTY: SearchSuggestions = {
  total: 0,
  products: [],
  categories: [],
  brands: [],
  popular: [],
};

/** The categories with the most products (children counted in their parents), any level. */
async function popularCategories(locale: Locale): Promise<SearchSuggestions["popular"]> {
  const [all, products] = await Promise.all([listCategories(), listProductsForSitemap()]);
  const counts = categoryProductCounts(
    all,
    products.map((p) => (p.categories ?? []).map((c) => c.id)),
  );
  return buildCategoryTree(all, locale)
    .flatMap((top) => [top, ...top.children])
    .filter((c) => (counts.get(c.id) ?? 0) > 0)
    .sort((a, b) => counts.get(b.id)! - counts.get(a.id)!)
    .slice(0, POPULAR)
    .map((c) => ({ name: c.name, href: href(c.path, locale) }));
}

/** One answer per (locale, query) for a few seconds; concurrent identical requests share it. */
function memoised(locale: Locale, q: string): { answer: Promise<Timed>; memoHit: boolean } {
  const key = `${locale}\n${q}`;
  const now = Date.now();
  const hit = memo.get(key);
  if (hit && now - hit.at < MEMO_MS) return { answer: hit.answer, memoHit: true };
  const answer = suggestions(locale, q);
  // A failed answer is not kept.
  answer.catch(() => memo.delete(key));
  memo.delete(key);
  memo.set(key, { at: now, answer });
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  return { answer, memoHit: false };
}

async function suggestions(locale: Locale, q: string): Promise<Timed> {
  if (q.length < MIN_QUERY) {
    return { body: { ...EMPTY, popular: await popularCategories(locale) } };
  }
  const started = performance.now();
  let searchMs = 0;
  const [result, all, brands] = await Promise.all([
    searchProducts(q, DEFAULT_STATE).finally(() => {
      searchMs = performance.now() - started;
    }),
    listCategories(),
    listBrands(),
  ]);
  // "No products" would not be true: the panel stays as it is and nothing caches the answer.
  if (result.indexDown && !result.total) throw new Error("the search index is away");
  const counts = result.indexed ? (result.facets[CATEGORY_FACET] ?? {}) : {};
  const brandCounts = result.indexed ? (result.facets.brand_handle ?? {}) : {};
  const search = href(routes.search, locale);
  const body: SearchSuggestions = {
    total: result.total,
    products: result.items.slice(0, PRODUCTS).map((item) => {
      const p = inLocale(item, locale);
      return {
        id: p.id,
        title: p.title,
        lang: p.titleEn ? "bn" : "en",
        href: href(p.path, locale),
        image: p.image,
        price: p.price,
        perMetre: p.perMetre,
      };
    }),
    categories: buildCategoryTree(all, locale)
      .filter((c) => (counts[c.handle] ?? 0) > 0)
      .sort((a, b) => counts[b.handle]! - counts[a.handle]!)
      .slice(0, CATEGORIES)
      .map((c) => ({
        name: c.name,
        href: `${search}?${new URLSearchParams({ category: c.handle, q })}`,
        count: counts[c.handle]!,
      })),
    brands: brands
      .filter((b) => (brandCounts[b.handle] ?? 0) > 0)
      .sort((a, b) => brandCounts[b.handle]! - brandCounts[a.handle]!)
      .slice(0, BRANDS)
      .map((b) => ({
        name: b.name,
        href: `${search}?${new URLSearchParams({ q, brand: b.handle })}`,
        count: brandCounts[b.handle]!,
      })),
    popular: [],
  };
  return { body, searchMs };
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const q = normaliseSuggestQuery(params.get("q"));
  const locale = routing.locales.find((l) => l === params.get("locale")) as Locale | undefined;
  if (!locale) return NextResponse.json(EMPTY, { headers: HEADERS });
  const started = performance.now();
  try {
    const { answer, memoHit } = memoised(locale, q);
    const timed = await answer;
    return NextResponse.json(timed.body, {
      headers: {
        ...HEADERS,
        "Server-Timing": serverTiming(performance.now() - started, timed, memoHit),
      },
    });
  } catch (err) {
    // Backend down: the panel shows nothing; the search form itself still works.
    console.error("search suggestions failed", err);
    return NextResponse.json(EMPTY, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
