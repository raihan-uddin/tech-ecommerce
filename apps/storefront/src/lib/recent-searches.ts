/** localStorage key of the header search's recent searches (at most 5), on this browser only. */
export const RECENT_SEARCHES_KEY = "tn_recent_searches";

/** They are the person's who signs out, not the browser's. */
export function clearRecentSearches() {
  try {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Private mode: nothing was stored.
  }
}
