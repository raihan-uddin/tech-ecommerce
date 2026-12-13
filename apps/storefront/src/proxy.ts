import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing.ts";
import { isProductionHost } from "./lib/hosts.ts";
import { indexNowKeyFile } from "./lib/indexnow.ts";
import { getRedirectRules, redirectLocation } from "./lib/redirects.ts";
import { site } from "./lib/site.ts";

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

export default async function proxy(request: NextRequest) {
  const production = isProductionHost(request.headers.get("host"), site.domains);
  const key = production && indexNowKeyFile(request.nextUrl.pathname, process.env.INDEXNOW_KEY);
  if (key) {
    return new NextResponse(key, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const plain = NO_LOCALE.test(request.nextUrl.pathname);
  const response =
    (plain ? null : await redirectFromList(request)) ??
    (plain ? NextResponse.next() : intl(request));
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
