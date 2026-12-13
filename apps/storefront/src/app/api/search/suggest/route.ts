import { NextResponse, type NextRequest } from "next/server";
import type { Locale } from "next-intl";
import { routing } from "../../../../i18n/routing.ts";
import { buildCategoryTree, href } from "../../../../lib/catalog/categories.ts";
import { DEFAULT_STATE } from "../../../../lib/catalog/listing.ts";
import { CATEGORY_FACET } from "../../../../lib/catalog/meili.ts";
import { listCategories } from "../../../../lib/data/categories.ts";
import { routes } from "../../../../lib/routes.ts";
import { parseQuery, searchProducts } from "../../../../lib/search.ts";

// GET /api/search/suggest?q=…&locale=… (issue 876): what the header's search panel shows while
// the shopper types. The same search as the results page (the index with the server-side key,
// or the Store API fallback), so the browser never talks to the search engine itself: the first
// products, the number of results, and the top-level categories that have results.

/** Fewer letters than this are not searched. */
const MIN_QUERY = 2;
const PRODUCTS = 4;
const CATEGORIES = 4;
// The same answer for everyone and safe to keep briefly (prices and stock change rarely).
const HEADERS = { "Cache-Control": "public, max-age=30" };

export interface SearchSuggestions {
  total: number;
  /** `id`: for the compare page's "Add product…" (issue 193). */
  products: {
    id: string;
    title: string;
    href: string;
    image: string | null;
    price: number | null;
  }[];
  categories: { name: string; href: string; count: number }[];
}

const EMPTY: SearchSuggestions = { total: 0, products: [], categories: [] };

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const q = parseQuery(params.get("q") ?? undefined);
  const locale = routing.locales.find((l) => l === params.get("locale")) as Locale | undefined;
  if (!locale || q.length < MIN_QUERY) return NextResponse.json(EMPTY, { headers: HEADERS });
  try {
    const [result, all] = await Promise.all([searchProducts(q, DEFAULT_STATE), listCategories()]);
    const counts = result.indexed ? (result.facets[CATEGORY_FACET] ?? {}) : {};
    const search = href(routes.search, locale);
    const body: SearchSuggestions = {
      total: result.total,
      products: result.items.slice(0, PRODUCTS).map((p) => ({
        id: p.id,
        title: p.title,
        href: href(p.path, locale),
        image: p.image,
        price: p.price,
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
    };
    return NextResponse.json(body, { headers: HEADERS });
  } catch (err) {
    // Backend down: the panel shows nothing; the search form itself still works.
    console.error("search suggestions failed", err);
    return NextResponse.json(EMPTY, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
