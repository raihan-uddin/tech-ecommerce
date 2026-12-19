import { LIMITS, type Limit, type ListingState } from "./listing.ts";

// Category "Load more" (issue 742). The next URL is written with history.replaceState, so reload
// and Back show everything loaded so far (`?upto=N`), and the click does not add a history entry.

export interface LoadMoreCursor {
  page: number;
  limit: number;
  total: number;
}

/** The next page a shopper can load, or null when the products so far reach the total. */
export function nextLoadMore(state: LoadMoreCursor): { page: number; limit: Limit } | null {
  if (state.total <= 0 || state.page * state.limit >= state.total) return null;
  const limit = LIMITS.find((value) => value === state.limit) ?? LIMITS[0];
  return { page: state.page + 1, limit };
}

// `page` is dropped on purpose: a visitor who landed on ?page=3 and loads more gets ?upto=N, and a
// reload then restores pages 1 to N, not 3 to N (the products above stay reachable and the URL
// stays one short, canonical-safe parameter).
/** Same path and query with `upto` (pages 1 to N are shown) set; `page` and `limit` are kept out of the way. */
export function loadMoreHref(currentHref: string, loaded: { upto: number }): string {
  const url = new URL(currentHref, "http://listing.local");
  url.searchParams.delete("page");
  if (loaded.upto > 1) url.searchParams.set("upto", String(loaded.upto));
  else url.searchParams.delete("upto");
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Replace the current history entry. There is no pushState, so this is not a new page view. */
export function replaceListingHistory(
  history: {
    readonly state: unknown;
    replaceState: (data: unknown, unused: string, url: string) => void;
  },
  href: string,
): void {
  history.replaceState(history.state, "", href);
}

/** Arguments the category page passes to the server action. Plain data only. */
/**
 * What the browser sends for the next window. Only the category handle and the raw query: the
 * server rebuilds filters, category ids and facet keys itself, the same way the page does, so a
 * crafted request cannot put unparsed values into a search filter.
 */
export interface LoadMoreRequest {
  locale: string;
  handle: string;
  query: Record<string, string | string[]>;
  state: ListingState;
  brand?: string;
  /** Attribute landing page: the one spec value the path already chose. */
  attribute?: { key: string; value: string };
}
