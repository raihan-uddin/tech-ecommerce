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
import { listCategories } from "../../../../lib/data/categories.ts";
import { listBrands } from "../../../../lib/data/facets.ts";
import { listProductsForSitemap } from "../../../../lib/data/products.ts";
import { routes } from "../../../../lib/routes.ts";
import { parseQuery, searchProducts } from "../../../../lib/search.ts";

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
// The same answer for everyone and safe to keep briefly (prices and stock change rarely).
const HEADERS = { "Cache-Control": "public, max-age=30" };

export interface SearchSuggestions {
  total: number;
  /**
   * `id`: for the compare page's "Add product…" (issue 193). `perMetre`: the price is per metre
   * (a cable sold by length, `metadata.unit = "m"`).
   */
  products: {
    id: string;
    title: string;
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

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const q = parseQuery(params.get("q") ?? undefined);
  const locale = routing.locales.find((l) => l === params.get("locale")) as Locale | undefined;
  if (!locale) return NextResponse.json(EMPTY, { headers: HEADERS });
  try {
    if (q.length < MIN_QUERY) {
      return NextResponse.json(
        { ...EMPTY, popular: await popularCategories(locale) },
        { headers: HEADERS },
      );
    }
    const [result, all, brands] = await Promise.all([
      searchProducts(q, DEFAULT_STATE),
      listCategories(),
      listBrands(),
    ]);
    const counts = result.indexed ? (result.facets[CATEGORY_FACET] ?? {}) : {};
    const brandCounts = result.indexed ? (result.facets.brand_handle ?? {}) : {};
    const search = href(routes.search, locale);
    const body: SearchSuggestions = {
      total: result.total,
      products: result.items.slice(0, PRODUCTS).map((p) => ({
        id: p.id,
        title: p.title,
        href: href(p.path, locale),
        image: p.image,
        price: p.price,
        perMetre: p.perMetre,
      })),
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
    return NextResponse.json(body, { headers: HEADERS });
  } catch (err) {
    // Backend down: the panel shows nothing; the search form itself still works.
    console.error("search suggestions failed", err);
    return NextResponse.json(EMPTY, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
