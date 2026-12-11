import "server-only";
import { toFilterPages, type ResolvedFilterPage } from "../catalog/filter-pages.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

/**
 * The indexable filter landing pages staff keep in admin (`GET /store/filter-pages`; issue 859).
 * Cached on `tags.listing`, which the backend drops when a page is added, edited or deleted, with
 * the same 10-minute safety net as the catalogue. A backend without the route (404) has none.
 */
export async function getFilterPages(): Promise<ResolvedFilterPage[]> {
  const feed = await storeGet<{ filter_pages?: unknown }>("/store/filter-pages", {
    tags: [tags.listing],
  });
  return toFilterPages(feed?.filter_pages);
}
