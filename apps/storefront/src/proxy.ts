import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing.ts";
import { isProductionHost } from "./lib/hosts.ts";
import { site } from "./lib/site.ts";

// Path-based locale only: "/bn/…" is Bangla, everything else is English (rewritten internally to
// the [locale] segment). No Accept-Language redirect.
const intl = createMiddleware(routing);

/** Paths served as-is, without the locale rewrite. */
const NO_LOCALE = /^\/(?:api\/|robots\.txt$|sitemap\.xml$|sitemaps\/)/;

export default function proxy(request: NextRequest) {
  const response = NO_LOCALE.test(request.nextUrl.pathname) ? NextResponse.next() : intl(request);
  // Staging and previews must never be indexed (robots.txt also disallows them) until the
  // N5 pre-launch lock (issue 628) takes over.
  if (!isProductionHost(request.headers.get("host"), site.domains)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  // Pages (no file extension), plus the API, robots.txt and the sitemaps for the staging header.
  matcher: [
    "/((?!api|_next|_vercel|.*\\..*).*)",
    "/api/:path*",
    "/robots.txt",
    "/sitemap.xml",
    "/sitemaps/:path*",
  ],
};
