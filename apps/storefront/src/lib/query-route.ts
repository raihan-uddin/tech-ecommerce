// Which route serves a catalogue URL (issue 1274).
//
// A page that reads `searchParams` is rendered per request, query or not, so a cached page must
// never read it. Listings (category, landing, brand, price list) read their query (sort, filters,
// page), and a filter change is a client-side navigation that must stay within the same route to
// keep the sidebar, focus and scroll (issue 1232): they stay on their own per-request routes.
// Pages without listing controls get a cached twin that the proxy rewrites clean URLs to:
//   - a product page `/{handle}` → `/[locale]/_p/{handle}` (ISR); with a query it stays on the
//     catch-all, rendered per request;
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
  "brand",
  "brands",
  "cart",
  "checkout",
  "compare",
  "contact",
  "deals",
  "delivery",
  "faq",
  "help",
  "how-to-buy",
  "icon",
  "opengraph-image",
  "order-confirmed",
  "package-builder",
  "price-list",
  "privacy",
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
 * listings, not products (`/{handle}` is either).
 */
export function catalogueRoutePath(
  pathname: string,
  search: URLSearchParams,
  locales: readonly string[],
  defaultLocale: string,
  topCategories: ReadonlySet<string>,
): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const locale = segments[0] && locales.includes(segments[0]) ? segments.shift()! : defaultLocale;
  const query = hasPageQuery(search);
  const [first, ...rest] = segments;
  if (!first || rest.length) return null;
  if (first === "brands") return query ? `/${locale}/${QUERY_SEGMENT}/brands` : null;
  if (query || own.has(first) || topCategories.has(first)) return null;
  return `/${locale}/${PRODUCT_SEGMENT}/${first}`;
}

/**
 * Whether the request is a listing's clean URL (category, landing, brand page, price list, no
 * query the page reads). Those are rendered per request but are the same for every visitor, so
 * the edge may keep them briefly (proxy.ts).
 */
export function isCleanListing(
  pathname: string,
  search: URLSearchParams,
  locales: readonly string[],
  topCategories: ReadonlySet<string>,
): boolean {
  if (hasPageQuery(search)) return false;
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] && locales.includes(segments[0])) segments.shift();
  const [first, ...rest] = segments;
  if (!first) return false;
  if (first === "brand" || first === "price-list") return rest.length === 1;
  return !own.has(first) && (rest.length > 0 || topCategories.has(first));
}

/** Whether an external request asks for a twin path directly (only the proxy may rewrite to it). */
export function isInternalPath(pathname: string, locales: readonly string[]): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] && locales.includes(segments[0])) segments.shift();
  return segments[0] === QUERY_SEGMENT || segments[0] === PRODUCT_SEGMENT;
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
