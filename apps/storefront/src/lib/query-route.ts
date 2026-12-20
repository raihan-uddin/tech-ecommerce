// Which route serves a catalogue URL (issue 1274).
//
// A page that reads `searchParams` is rendered per request, query or not, so a cached page must
// never read it. Listings (category, landing, brand, price list) read their query (sort, filters,
// page), and a filter change is a client-side navigation that must stay within the same route to
// keep the sidebar, focus and scroll (issue 1232): they stay on their own per-request routes.
// Pages without listing controls get a cached twin that the proxy rewrites clean URLs to:
//   - a product page `/{handle}` → `/[locale]/_p/{handle}` (ISR), for a handle in the catalogue
//     list in memory only (issue 1482: a notFound() render of an ISR route is cached like a page);
//     with a query, or an unknown handle, it stays on the catch-all, rendered per request;
//   - All Brands `/brands?q=…` → `/[locale]/_q/brands` (per request; the search is a plain GET
//     form, so no client state is lost); the clean `/brands` is the cached route.

type Query = Record<string, string | string[] | undefined>;

/** Internal path segments of the twins (`app/[locale]/%5Fp`, `app/[locale]/%5Fq`). Never linked. */
export const PRODUCT_SEGMENT = "_p";
export const QUERY_SEGMENT = "_q";

/**
 * Top-level folders and metadata routes of `app/[locale]` and `app/(checkout)/[locale]` other than
 * the catalogue catch-all. A path starting with one of them is not a category or product page.
 * test/query-route.test.ts keeps this list in step with the folders.
 */
export const OWN_ROUTES = [
  "about",
  "account",
  "apple-icon",
  "author",
  "brand",
  "brands",
  "campaign",
  "cart",
  "checkout",
  "compare",
  "contact",
  "cookie-policy",
  "corporate-sales",
  "deals",
  "delivery",
  "emi-terms",
  "faq",
  "guides",
  "help",
  "how-to-buy",
  "icon",
  "offers",
  "opengraph-image",
  "order-confirmed",
  "package-builder",
  "payment-terms",
  "price-list",
  "privacy",
  "refund",
  "returns",
  "reward-points",
  "search",
  "stores",
  "terms",
  "track-order",
  "warranty",
] as const;

const own = new Set<string>(OWN_ROUTES);

/** Ad and analytics tags and the router's own `_rsc`: the page ignores them, so they stay cached. */
const IGNORED_PARAM = /^(?:utm_[a-z_]+|fbclid|gclid|gbraid|wbraid|msclkid|ttclid|_rsc)$/i;

/** Whether the query has a parameter the page may read. */
export function hasPageQuery(search: URLSearchParams): boolean {
  for (const key of search.keys()) if (!IGNORED_PARAM.test(key)) return true;
  return false;
}

/**
 * The internal twin path for a page request, or null to serve it as routed. `pathname` is the
 * external path ("/cctv-camera", "/bn/brands"): English has no prefix, any other locale has its
 * own. `topCategories`: the handles of the top-level categories, whose one-segment paths are
 * listings, not products (`/{handle}` is either). `products`: the known product handles
 * (lib/product-handles.ts), null before the list has loaded; any other path is a listing or a 404,
 * rendered per request so that it never becomes a cache entry.
 */
export function catalogueRoutePath(
  pathname: string,
  search: URLSearchParams,
  locales: readonly string[],
  defaultLocale: string,
  topCategories: ReadonlySet<string>,
  products: ReadonlySet<string> | null,
): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const locale = segments[0] && locales.includes(segments[0]) ? segments.shift()! : defaultLocale;
  const query = hasPageQuery(search);
  const [first, ...rest] = segments;
  if (!first || rest.length) return null;
  if (first === "brands") return query ? `/${locale}/${QUERY_SEGMENT}/brands` : null;
  if (query || own.has(first) || topCategories.has(first) || !products?.has(first)) return null;
  return `/${locale}/${PRODUCT_SEGMENT}/${first}`;
}

/** Edge only (`s-maxage`): browsers keep asking, so a purge or a new price shows on reload. */
export const EDGE_CACHE = "public, s-maxage=60";

/** Guides are ISR for 10 minutes (issue 519). Longer than the catalogue's 60 s. */
export const CMS_EDGE_CACHE = "public, s-maxage=600";

/**
 * next.config.ts `headers()` rules: the catalogue's documents (category, landing, product, brand
 * page, price list, every locale) may be kept at the edge for 60 s; their HTML is the same for
 * every visitor. Listings are rendered per request (their filters must stay on one route, issue
 * 1232), so this is their only shared cache. Never on the App Router's own requests (`RSC`,
 * prefetch, `_rsc`): an `RSC: 1` call without `_rsc` is answered with a 307. These rules see the
 * original request; the proxy cannot (Next strips router headers before it runs). The proxy marks
 * a query the page reads `no-store`, and its header wins over these.
 */
export function edgeCacheRules(locales: readonly string[], defaultLocale: string) {
  const handle = "[a-z0-9][a-z0-9-]*";
  const reserved = [...OWN_ROUTES, ...locales, "api", "feeds", "sitemaps", "brand-icon"];
  const first = `(?!(?:${reserved.join("|")})(?![a-z0-9-]))${handle}`;
  const prefixes = ["", ...locales.filter((l) => l !== defaultLocale).map((l) => `/${l}`)];
  return prefixes
    .flatMap((p) => [
      `${p}/brand/:handle(${handle})`,
      `${p}/price-list/:category(${handle})`,
      `${p}/:first(${first})`,
      `${p}/:first(${first})/:sub(${handle})`,
      `${p}/:first(${first})/:sub(${handle})/:brand(${handle})`,
    ])
    .map((source) => ({
      source,
      missing: [
        { type: "header" as const, key: "rsc" },
        { type: "header" as const, key: "next-router-prefetch" },
        { type: "header" as const, key: "next-router-state-tree" },
        { type: "query" as const, key: "_rsc" },
      ],
      headers: [{ key: "Cache-Control", value: EDGE_CACHE }],
    }));
}

const CACHE_MISSING = [
  { type: "header" as const, key: "rsc" },
  { type: "header" as const, key: "next-router-prefetch" },
  { type: "header" as const, key: "next-router-state-tree" },
  { type: "query" as const, key: "_rsc" },
];

/**
 * `/guides` and `/author` (and `/bn/…`) may be kept at the edge for 10 minutes. Both
 * folders are in `OWN_ROUTES`, so the catalogue rules do not match them.
 */
export function cmsEdgeCacheRules(locales: readonly string[], defaultLocale: string) {
  const prefixes = ["", ...locales.filter((l) => l !== defaultLocale).map((l) => `/${l}`)];
  return prefixes
    .flatMap((p) => [`${p}/guides`, `${p}/guides/:path*`, `${p}/author`, `${p}/author/:path*`])
    .map((source) => ({
      source,
      missing: CACHE_MISSING,
      headers: [{ key: "Cache-Control", value: CMS_EDGE_CACHE }],
    }));
}

/** Whether an external request asks for a twin path directly (only the proxy may rewrite to it). */
export function isInternalPath(pathname: string, locales: readonly string[]): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] && locales.includes(segments[0])) segments.shift();
  // `%5Fp` is the folder name: an encoded underscore must not reach the twin either.
  let first = segments[0] ?? "";
  try {
    first = decodeURIComponent(first);
  } catch {
    // Malformed escapes: not a twin path.
  }
  return first === QUERY_SEGMENT || first === PRODUCT_SEGMENT;
}

const NO_QUERY: Promise<Query> = Promise.resolve({});

/**
 * The cached twin's page or metadata function: the shared implementation with an empty query, so
 * the route never reads `searchParams` and stays static.
 */
export function withoutQuery<P, R>(
  fn: (props: { params: P; searchParams: Promise<Query> }) => R,
): (props: { params: P }) => R {
  return ({ params }) => fn({ params, searchParams: NO_QUERY });
}

/**
 * Whether a listing read may go to the data cache: only for the clean URL, one entry per page.
 * Filter and sort combinations are unbounded and stay uncached (lib/search.ts).
 */
export function isCleanQuery(query: Query): boolean {
  return Object.entries(query).every(([k, v]) => v === undefined || IGNORED_PARAM.test(k));
}
