// Recently viewed product ids in the `tn_recent` cookie, up to 5 ids, for the empty cart page's
// "Recently Viewed" row (F-17 252:45428, #909). It is browsing history, so it is written only
// for a visitor who accepted cookies (`tn_consent`, lib/consent.ts); without it there is no row.

export const RECENT_COOKIE = "tn_recent";
export const RECENT_MAX = 5;

const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** Parse a comma-separated `tn_recent` cookie value into unique safe product ids (max 5). */
export function parseRecentIds(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const id = part.trim();
    if (!SAFE_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= RECENT_MAX) break;
  }
  return out;
}

/** Prepend `id` to the recently viewed list, deduplicating and capping at `RECENT_MAX`. */
export function pushRecentId(current: readonly string[], id: string): string[] {
  if (!SAFE_ID.test(id)) return [...current].slice(0, RECENT_MAX);
  return [id, ...current.filter((x) => x !== id)].slice(0, RECENT_MAX);
}

const THIRTY_DAYS = 60 * 60 * 24 * 30;

/** `document.cookie` assignment that expires `tn_recent`. `Secure` on https. */
export function clearRecentCookie(secure: boolean): string {
  return `${RECENT_COOKIE}=; Path=/; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=0`;
}

/** Clear history (issue 141): expire the cookie and hide the row. */
export function clearHistoryResult(secure: boolean): { cookie: string; visible: false } {
  return { cookie: clearRecentCookie(secure), visible: false };
}

/**
 * The row is rendered only when products were found. A first-time visitor has none, so the page
 * does not reserve height for an empty row.
 */
export function showRecentRow(count: number): boolean {
  return count > 0;
}

/**
 * The `document.cookie` assignment after a product view: the list with `id` first when the
 * visitor accepted cookies, otherwise the cookie's removal. `Secure` on https.
 */
export function recentCookie(
  raw: string | undefined,
  id: string,
  consented: boolean,
  secure: boolean,
): string {
  if (!consented) return clearRecentCookie(secure);
  const attrs = `Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
  const ids = pushRecentId(parseRecentIds(raw), id);
  return `${RECENT_COOKIE}=${encodeURIComponent(ids.join(","))}; ${attrs}; Max-Age=${THIRTY_DAYS}`;
}
