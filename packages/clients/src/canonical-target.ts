/**
 * Where a product's canonical override points (issue 1324), judged the same way by the admin
 * widget's check and by the storefront. Pure functions, no dependencies: the backend's Jest loads
 * this file.
 */

/**
 * Top-level folders and metadata routes of the storefront's `app/[locale]` and
 * `app/(checkout)/[locale]` other than the catalogue catch-all. A path starting with one of them
 * is not a category or product page. The storefront's test/query-route.test.ts keeps this list in
 * step with the folders.
 */
export const OWN_ROUTES = [
  "about",
  "account",
  "apple-icon",
  "author",
  "b",
  "brand",
  "brands",
  "campaign",
  "cart",
  "checkout",
  "cms-preview",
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
  "email-preferences",
  "recently-viewed",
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

/**
 * The handle a canonical path names, or null when this check cannot judge the path: the home
 * page, a deeper path (category and filter pages), a page of the shop's own (`/about`). A leading
 * `/bn` is the Bangla copy of the same page and is dropped.
 */
export function canonicalHandle(path: string): string | null {
  const segments = path.split("/").filter(Boolean);
  if (segments[0] === "bn") segments.shift();
  const [first] = segments;
  if (segments.length !== 1 || !first || own.has(first)) return null;
  return first;
}

export type CanonicalProblem = "noindex" | "redirected" | "missing";

/**
 * What is wrong with a canonical target, or null when it is fine. `exists`: a published product
 * or a category of the shop. A product that redirects to its successor is reported as such before
 * "noindex", although it is noindex too: that is the reason staff can act on.
 */
export function canonicalProblem(target: {
  exists: boolean;
  redirected?: boolean;
  noindex?: boolean;
}): CanonicalProblem | null {
  if (!target.exists) return "missing";
  if (target.redirected) return "redirected";
  if (target.noindex) return "noindex";
  return null;
}
