// Dotted paths that are not files (issue 1486). The proxy matcher skips any path with a dot, so
// `/wp-login.php`, `/.env` or `/en/guides/x.php` reached the `[locale]` routes unrewritten and
// were stored as ISR 404s (`x-nextjs-cache: HIT`, a route-cache file each). next.config.ts sends
// them to a per-request 404 page instead, with an `afterFiles` rewrite: it runs after real files
// (public/, /_next/static) and the app's static routes (robots.txt, sitemap.xml, llms.txt,
// manifest.webmanifest, palette.css), and before dynamic routes, so only paths no file answers get
// here. The dynamic route handlers whose paths have a dot are left alone.

import { QUERY_SEGMENT } from "./query-route.ts";

/** First segments of route handlers that serve dotted paths themselves (or are Next's own). */
export const DOTTED_ROUTE_PREFIXES = [
  "_next",
  "api",
  "brand-icon",
  "cms",
  "feeds",
  "sitemaps",
] as const;

/** The per-request 404 page (`app/[locale]/%5Fq/missing`), under the `_q` twins. */
export const MISSING_SEGMENT = "missing";

/** next.config.ts `rewrites()` entries: every dotted path to its locale's per-request 404. */
export function dottedPathRewrites(locales: readonly string[], defaultLocale: string) {
  const dotted = `(?!(?:${DOTTED_ROUTE_PREFIXES.join("|")})(?:/|$)).*\\..*`;
  return [
    ...locales
      .filter((l) => l !== defaultLocale)
      .map((l) => ({
        source: `/${l}/:path(${dotted})`,
        destination: `/${l}/${QUERY_SEGMENT}/${MISSING_SEGMENT}`,
      })),
    {
      source: `/:path(${dotted})`,
      destination: `/${defaultLocale}/${QUERY_SEGMENT}/${MISSING_SEGMENT}`,
    },
  ];
}
