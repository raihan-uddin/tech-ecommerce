import type { MetadataRoute } from "next";
import { ATTR_PARAM, PRICE_MAX, PRICE_MIN } from "./catalog/filters.ts";

// robots.txt rules (SEO Center, issue 520; seo-research §4.10). Pure, so the rules are tested
// without a request. Production only: robots.ts answers `Disallow: /` on any other host.

/** Pages that are private or per-visitor: never worth a crawl, in every locale. */
export const PRIVATE_PATHS = ["/cart", "/checkout", "/account", "/wishlist", "/search"] as const;

/**
 * Query parameters of filtered, sorted or tracked lists (lib/catalog/filters.ts and listing.ts:
 * every key `filterEntries` and `listingQuery` write). These lists are noindex and canonical to
 * the plain page; `?page=` stays crawlable (paginated pages are self-canonical).
 */
export const CRAWL_BLOCKED_PARAMS = [
  "brand",
  PRICE_MIN,
  PRICE_MAX,
  ATTR_PARAM,
  "in_stock",
  "sort",
  "limit",
  "view",
  "utm_",
] as const;

/** A param name ending in "_" is a prefix (`attr_…`, `utm_…`); the others are whole names. */
const paramPattern = (p: string) => `/*?*${p.endsWith("_") ? p : `${p}=`}`;

export function robotsRules(opts: {
  localePrefixes: readonly string[];
  blockedUserAgents: readonly string[];
}): MetadataRoute.Robots["rules"] {
  const disallow = [
    "/api/",
    ...opts.localePrefixes.flatMap((prefix) => [
      ...PRIVATE_PATHS.map((p) => `${prefix}${p}`),
      // The ad-hoc compare tool (its own picks); curated /compare/a-vs-b pages stay crawlable.
      `${prefix}/compare$`,
      `${prefix}/compare?`,
      // Shared builder packages (issue 600). With the slash: "/b" alone would block /brands.
      `${prefix}/b/`,
    ]),
    ...CRAWL_BLOCKED_PARAMS.map(paramPattern),
  ];
  return [
    { userAgent: "*", allow: "/", disallow },
    ...(opts.blockedUserAgents.length
      ? [{ userAgent: [...opts.blockedUserAgents], disallow: "/" }]
      : []),
  ];
}
