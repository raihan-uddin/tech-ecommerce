import "server-only";
import { toRedirectRules, type RedirectRules } from "../redirects.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * Redirect rules for static routes (sitemap, mega menu). Cached on `tags.redirects`
 * with the same 10-minute safety net as the catalogue (`storeGet`).
 *
 * The proxy keeps `getRedirectRules()` (`cache: "no-store"`, one minute in memory).
 * The proxy does not use this data cache, and a missed revalidation webhook must not
 * leave a 301 stale for the whole safety window.
 */
export async function getCachedRedirectRules(): Promise<RedirectRules> {
  const feed = await storeGet<{ redirects?: unknown }>("/store/redirects", {
    tags: [tags.redirects],
  });
  return toRedirectRules(feed);
}
