// The shopper's wishlist in the browser (issue 196): which variants are saved, for the header
// count and the hearts. Signed-in customers' lists live in the backend (GET /api/wishlist, the
// wishlist server actions); a guest's list is kept in localStorage (`tn_wishlist`, only what the
// shopper saved: no consent needed, nothing is sent anywhere) and merged into the account at the
// first refresh after sign-in, then cleared. The server renders no hearts' state, so cached pages
// stay the same for every visitor.

export const GUEST_KEY = "tn_wishlist";
/** Same limit as the backend's. */
export const WISHLIST_MAX = 100;
/** The backend takes up to 50 ids per call. */
export const MERGE_BATCH = 50;

const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** A guest list from storage: unique safe ids, at most `WISHLIST_MAX`; anything else is empty. */
export function parseGuestList(raw: string | null): string[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const ids = data.filter((x): x is string => typeof x === "string" && SAFE_ID.test(x));
  return [...new Set(ids)].slice(0, WISHLIST_MAX);
}

/**
 * The guest list after a heart tap: `id` added first, or removed when it was saved. `null` when
 * it cannot be added (full, or not a valid id).
 */
export function toggleGuest(list: readonly string[], id: string): string[] | null {
  if (list.includes(id)) return list.filter((x) => x !== id);
  if (!SAFE_ID.test(id) || list.length >= WISHLIST_MAX) return null;
  return [id, ...list];
}

/** Batches of ids for merging a guest list into the account. */
export function batches(ids: readonly string[], size = MERGE_BATCH): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/**
 * How much the price fell since the product was saved, in whole percent (0 when it did not, when
 * either price is missing, or when the fall rounds to nothing): the wishlist's "Price ↓ 10%".
 */
export function priceDropPercent(added: number | null, now: number | null): number {
  if (!added || now === null || now >= added) return 0;
  return Math.round((1 - now / added) * 100);
}
