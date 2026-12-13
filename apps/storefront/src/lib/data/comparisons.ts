import "server-only";
import { toComparisons, type Comparison } from "../catalog/comparisons.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * The "X vs Y" pages staff keep in admin (`GET /store/comparisons`; issue 194). Cached on
 * `tags.catalog`, refreshed when the backend drops `listing` (a page added, edited, published or
 * deleted), like the filter pages. A backend without the route (404) has none.
 */
export async function getComparisons(): Promise<Comparison[]> {
  const feed = await storeGet<{ comparisons?: unknown }>("/store/comparisons", {
    tags: [tags.catalog],
  });
  return toComparisons(feed?.comparisons);
}
