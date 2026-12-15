import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing.ts";
import { isProductionHost } from "./lib/hosts.ts";
import { indexNowKeyFile } from "./lib/indexnow.ts";
import { gonePageHtml } from "./lib/gone-page.ts";
import { catalogueRoutePath, isCleanListing, isInternalPath } from "./lib/query-route.ts";
import { getGonePaths, getRedirectRules, isGone, redirectLocation } from "./lib/redirects.ts";
import { site } from "./lib/site.ts";
import { getTopCategoryHandles } from "./lib/top-categories.ts";

// Path-based locale only: "/bn/…" is Bangla, everything else is English (rewritten internally to
// the [locale] segment). No Accept-Language redirect.
const intl = createMiddleware(routing);

/** Paths served as-is, without the locale rewrite (a `.txt` that is not the IndexNow key too). */
const NO_LOCALE = /^\/(?:api\/|robots\.txt$|sitemap\.xml$|sitemaps\/|feeds\/|[^/]+\.txt$)/;

/** The admin's 301 for this page request, if its path is on the Redirects list (issue 261). */
async function redirectFromList(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const to = redirectLocation(
    await getRedirectRules(),
    request.nextUrl.pathname,
    routing.locales,
    routing.defaultLocale,
  );
  if (!to) return null;
  // Same host, new path, query string kept (Next sends a same-origin Location as a path).
  const url = request.nextUrl.clone();
  url.pathname = to;
  return NextResponse.redirect(url, 301);
}

/** A real 410 for a path the admin marked gone (issue 517): checked before the 301 rules. */
async function goneFromList(request: NextRequest): Promise<NextResponse | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const { pathname } = request.nextUrl;
  if (!isGone(await getGonePaths(), pathname, routing.locales, routing.defaultLocale)) return null;
  return new NextResponse(request.method === "HEAD" ? null : gonePageHtml(pathname, site.name), {
    status: 410,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex, nofollow",
      // Short, so removing the rule in admin takes effect soon (the rules list lives a minute).
      "cache-control": "public, max-age=60",
    },
  });
}

/** Edge only (`s-maxage`): browsers keep asking, so a purge or a new price shows on reload. */
const LISTING_CACHE = "public, s-maxage=60";

/**
 * A product page's clean URL goes to its cached twin, All Brands with `?q=` to its per-request
 * twin (lib/query-route.ts, issue 1274). Every method, so a server action re-renders the same
 * route the page came from. The locale redirects next-intl decided (e.g. /en/… to /…) are kept.
 */
async function catalogueRoute(
  request: NextRequest,
  intlResponse: NextResponse,
): Promise<NextResponse> {
  if (intlResponse.headers.has("location")) return intlResponse;
  const path = catalogueRoutePath(
    request.nextUrl.pathname,
    request.nextUrl.searchParams,
    routing.locales,
    routing.defaultLocale,
    await getTopCategoryHandles(),
  );
  if (!path) {
    // A listing's clean URL is rendered per request (its filters must stay on one route) but is
    // the same for every visitor: the edge may keep it for the 60 s Edge TTL (ADR 0006 §2). The
    // backend purges category pages on a price or stock change.
    const { method } = request;
    if (
      (method === "GET" || method === "HEAD") &&
      isCleanListing(
        request.nextUrl.pathname,
        request.nextUrl.searchParams,
        routing.locales,
        await getTopCategoryHandles(),
      )
    ) {
      intlResponse.headers.set("Cache-Control", LISTING_CACHE);
    }
    return intlResponse;
  }
  const url = request.nextUrl.clone();
  url.pathname = path;
  // The locale header next-intl sets on its own rewrites (its request config may read it).
  const headers = new Headers(request.headers);
  headers.set("X-NEXT-INTL-LOCALE", path.split("/")[1]!);
  return NextResponse.rewrite(url, { request: { headers } });
}

export default async function proxy(request: NextRequest) {
  const production = isProductionHost(request.headers.get("host"), site.domains);
  const key = production && indexNowKeyFile(request.nextUrl.pathname, process.env.INDEXNOW_KEY);
  if (key) {
    return new NextResponse(key, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const plain = NO_LOCALE.test(request.nextUrl.pathname);
  // The twins of the catalogue routes are internal (issue 1274).
  if (!plain && isInternalPath(request.nextUrl.pathname, routing.locales)) {
    return new NextResponse(null, { status: 404 });
  }
  const response =
    (plain ? null : await goneFromList(request)) ??
    (plain ? null : await redirectFromList(request)) ??
    (plain ? NextResponse.next() : await catalogueRoute(request, intl(request)));
  // Staging and previews must never be indexed (robots.txt also disallows them) until the
  // N5 pre-launch lock (issue 628) takes over.
  if (!production) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  // Pages (no file extension), plus the API, robots.txt, the sitemaps and the feeds for the staging header.
  matcher: [
    "/((?!api|_next|_vercel|.*\\..*).*)",
    "/api/:path*",
    "/robots.txt",
    "/sitemap.xml",
    "/sitemaps/:path*",
    "/feeds/:path*",
    // The IndexNow key file (`/<key>.txt`, issue 523); other .txt paths pass straight through.
    "/:file([A-Za-z0-9-]{8,128}\\.txt)",
  ],
};
