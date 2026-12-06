import { LIMITS, type Limit, type ListingState } from "./listing.ts";

// Category "Load more" (issue 742). The next URL is written with history.replaceState, so reload
// and Back land on the same page and limit, and the click does not add a history entry.

export interface LoadMoreCursor {
  page: number;
  limit: number;
  total: number;
}

/** The next window a shopper can load, or null when this page already shows the last product. */
export function nextLoadMore(state: LoadMoreCursor): { page: number; limit: Limit } | null {
  if (state.total <= 0 || state.page * state.limit >= state.total) return null;
  // On the first page, grow the page size so a reload still shows everything loaded so far.
  if (state.page === 1) {
    const bigger = LIMITS.find((limit) => limit > state.limit);
    if (bigger) return { page: 1, limit: bigger };
  }
  const limit = LIMITS.find((value) => value === state.limit) ?? LIMITS[0];
  return { page: state.page + 1, limit };
}

/** Same path and query, with `page` and `limit` set. Other parameters stay. */
export function loadMoreHref(currentHref: string, next: { page: number; limit: number }): string {
  const url = new URL(currentHref, "http://listing.local");
  url.searchParams.set("page", String(next.page));
  url.searchParams.set("limit", String(next.limit));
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
}
