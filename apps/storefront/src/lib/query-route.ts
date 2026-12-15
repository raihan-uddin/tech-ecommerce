// Catalogue pages with and without a query string (issue 1274).
//
// The clean URL of a category, product, brand, brands index or price list is one cached page
// (ISR, revalidated by tag and the 10-minute safety net). A page that read `searchParams` would be
// rendered per request, query or not, so the cached routes never read it. A URL whose query the
// page uses (sort, filters, page, `?q=`) is rewritten by the proxy to a twin route under
// `/[locale]/_q/…` that does read it and is rendered per request: filter combinations are
// unbounded and must not grow the page cache.

type Query = Record<string, string | string[] | undefined>;

/** The internal path segment of the per-request twins (`app/[locale]/%5Fq`). Never linked. */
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

/** Whether `segments` (locale-free) are served by a catalogue route that has a twin. */
function hasTwin(segments: readonly string[]): boolean {
  const [first, ...rest] = segments;
  if (!first) return false;
  if (first === "brands") return rest.length === 0;
  if (first === "brand" || first === "price-list") return rest.length === 1;
  return !own.has(first);
}

/**
 * The internal twin path for a page request whose query the page reads, or null to serve the
 * cached route. `pathname` is the external path ("/cctv-camera", "/bn/brand/dahua"): English has
 * no prefix, any other locale has its own.
 */
export function queryRoutePath(
  pathname: string,
  search: URLSearchParams,
  locales: readonly string[],
  defaultLocale: string,
): string | null {
  if (!hasPageQuery(search)) return null;
  const segments = pathname.split("/").filter(Boolean);
  const locale = segments[0] && locales.includes(segments[0]) ? segments.shift()! : defaultLocale;
  if (!hasTwin(segments)) return null;
  return `/${locale}/${QUERY_SEGMENT}/${segments.join("/")}`;
}

/** Whether an external request asks for a twin path directly (only the proxy may rewrite to it). */
export function isQueryRoutePath(pathname: string, locales: readonly string[]): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] && locales.includes(segments[0])) segments.shift();
  return segments[0] === QUERY_SEGMENT;
}

const NO_QUERY: Promise<Query> = Promise.resolve({});

/**
 * The cached route's page or metadata function: the shared implementation with an empty query, so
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
  return Object.values(query).every((v) => v === undefined);
}
