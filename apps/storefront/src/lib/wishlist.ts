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
 * How much the price fell since the product was saved, in whole taka (0 when it did not, or when
 * either price is missing): the wishlist's "↓ ৳2,000 since added" (M21 136:691).
 */
export function priceDropAmount(added: number | null, now: number | null): number {
  if (!added || now === null || now >= added) return 0;
  return Math.round(added - now);
}

/**
 * The guest wishlist page (issue 1555) is rendered on the server from `?v=` (variant ids, comma
 * separated, newest first), which the browser fills from its own list. Unsafe ids are dropped.
 */
export const GUEST_PARAM = "v";

export function parseGuestParam(raw: string | string[] | undefined): string[] {
  const text = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const ids = text.split(",").filter((x) => SAFE_ID.test(x));
  return [...new Set(ids)].slice(0, WISHLIST_MAX);
}

/** The page address for a guest list: the bare path when the list is empty. */
export function guestWishlistPath(path: string, list: readonly string[]): string {
  return list.length ? `${path}?${GUEST_PARAM}=${list.join(",")}` : path;
}

/** What "Add All to Cart" needs to know of a saved product (a card product, lib/catalog). */
export interface WishlistCartProduct {
  id: string;
  title: string;
  price: number | null;
  stock: "in_stock" | "low_stock" | "out_of_stock" | null;
  minQuantity?: number;
}

/**
 * "Add All to Cart" on the wishlist (issue 196, F-29): the saved variant of every product that can
 * be bought now, one of each (or the least a per-metre product sells), in the list's order. Out
 * of stock and call-for-price products are named as skipped; a product no longer in the catalogue
 * has no card on the page either and is left out.
 */
export function wishlistCartPlan(
  saved: readonly { product_id: string; variant_id: string }[],
  products: readonly WishlistCartProduct[],
): { lines: { variant_id: string; quantity: number; title: string }[]; skipped: string[] } {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines: { variant_id: string; quantity: number; title: string }[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const item of saved) {
    if (seen.has(item.product_id)) continue;
    seen.add(item.product_id);
    const p = byId.get(item.product_id);
    if (!p) continue;
    if (p.price === null || p.stock === "out_of_stock") skipped.push(p.title);
    else lines.push({ variant_id: item.variant_id, quantity: p.minQuantity ?? 1, title: p.title });
  }
  return { lines, skipped };
}
