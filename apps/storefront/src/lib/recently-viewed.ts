// Recently viewed product ids in a non-PII functional cookie (`tn_recent`), up to 5 ids,
// for the empty cart page's "Recently Viewed" row (F-17 252:45428, #909).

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
