import { isProductionHost } from "./indexnow";

/**
 * A product's canonical override as staff may paste it (issue 304): a full URL of this shop
 * (a production domain, its www. form, or the storefront's own host, e.g. staging) becomes its
 * path, so the storefront builds the canonical with its own origin. Anything else is returned
 * unchanged, and the shared rule (`canonicalPath`) then refuses it: another domain, a query or
 * a fragment are never accepted.
 */
export function sameSiteCanonical(
  value: unknown,
  domains: readonly string[],
  storefrontUrl: string | undefined,
): unknown {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return value;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return value;
  }
  if (url.search || url.hash || url.username || url.password) return value;
  let own = isProductionHost(url.host, domains);
  if (!own && storefrontUrl) {
    try {
      own = new URL(storefrontUrl).host.toLowerCase() === url.host.toLowerCase();
    } catch {
      own = false;
    }
  }
  return own ? url.pathname : value;
}
