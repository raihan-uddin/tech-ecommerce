// The wishlist store in the browser (issue 196): see lib/wishlist.ts for where lists are kept.
// The header count and every heart subscribe here; a heart tap publishes the new list at once.

import { addToWishlist, removeFromWishlist, type WishlistResult } from "./actions/wishlist.ts";
import { SIGNED_IN_COOKIE } from "./signed-in.ts";
import { batches, GUEST_KEY, parseGuestList, toggleGuest } from "./wishlist.ts";
import { settle } from "./safe-action.ts";

export const WISHLIST_CHANGED = "tn-wishlist";

let current: readonly string[] | null = null;
/** Goes up with every heart tap published, so a list asked for before it is not used after it. */
let taps = 0;

export const getWishlist = () => current;

export const subscribeWishlist = (onChange: () => void) => {
  window.addEventListener(WISHLIST_CHANGED, onChange);
  return () => window.removeEventListener(WISHLIST_CHANGED, onChange);
};

function apply(next: readonly string[]) {
  if (current && current.length === next.length && current.every((x, i) => x === next[i])) return;
  current = next;
  window.dispatchEvent(new Event(WISHLIST_CHANGED));
}

const signedIn = () => document.cookie.split("; ").includes(`${SIGNED_IN_COOKIE}=1`);

function readGuest(): string[] {
  try {
    return parseGuestList(window.localStorage.getItem(GUEST_KEY));
  } catch {
    return []; // Storage blocked (private mode, site data off).
  }
}

function writeGuest(list: readonly string[]) {
  try {
    if (list.length) window.localStorage.setItem(GUEST_KEY, JSON.stringify(list));
    else window.localStorage.removeItem(GUEST_KEY);
  } catch {
    // Storage blocked: the heart still shows the change for this page.
  }
}

let refreshing: Promise<void> | null = null;

/** The account list was loaded for this signed-in state (null: not yet, or signed out since). */
let loadedSignedIn: boolean | null = null;

/**
 * Loads the list: the guest's from storage, or the account's. A guest list left from before
 * sign-in is merged into the account first (the backend fills the room left up to 100), and
 * storage is cleared after the attempt, so it is not tried again on every page. Only a backend
 * that did not answer (down, offline) keeps it for the next page.
 */
export function refreshWishlist(): Promise<void> {
  if (refreshing) return refreshing;
  const run = (async () => {
    try {
      if (!signedIn()) {
        loadedSignedIn = false;
        apply(readGuest());
        return;
      }
      const guest = readGuest();
      if (guest.length) {
        let unanswered = false;
        for (const ids of batches(guest)) {
          const res = await addToWishlist(ids);
          if ("error" in res && res.error === "failed") unanswered = true;
        }
        if (!unanswered) writeGuest([]);
      }
      const before = taps;
      const res = await fetch("/api/wishlist", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { variant_ids?: unknown };
      if (Array.isArray(data.variant_ids)) {
        // A heart was tapped while this was on its way: that answer is the newer list.
        if (taps === before) apply(data.variant_ids.map(String));
        loadedSignedIn = true;
      }
    } catch {
      // Offline or backend down: no count, hearts look unsaved.
    }
  })();
  // Cleared once settled (a guest's refresh settles at once, before this line runs).
  refreshing = run.finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/**
 * On a navigation: asks the backend only when it has to, i.e. the account list was not loaded
 * yet (first page, or just signed in) or a guest list is waiting to be merged. A signed-out
 * visitor's list is read from storage (no request). Hearts publish their own changes.
 */
export function refreshWishlistIfNeeded(): Promise<void> | void {
  if (!signedIn() || loadedSignedIn !== true || readGuest().length) return refreshWishlist();
}

/** `signin`: the session ended, so the account keeps the product; the shopper must sign in. */
export type ToggleOutcome = "added" | "removed" | "full" | "signin" | "error";

/**
 * Saves or removes `variantId` for this shopper, and publishes the new list. `saved` is what the
 * heart showed when it was tapped: a tap does what the shopper saw, also before the list is loaded.
 */
export async function toggleWishlist(
  variantId: string,
  saved = current?.includes(variantId) ?? false,
): Promise<ToggleOutcome> {
  if (!signedIn()) {
    const list = readGuest();
    const next = list.includes(variantId) === saved ? toggleGuest(list, variantId) : list;
    if (!next) return "full";
    writeGuest(next);
    apply(next);
    return saved ? "removed" : "added";
  }
  const res = await settle<WishlistResult>(
    () => (saved ? removeFromWishlist(variantId) : addToWishlist([variantId])),
    () => ({ error: "failed" }),
  );
  if ("error" in res) {
    // Signed out meanwhile: the flag cookie was stale; keep it as a guest item instead. A removal
    // cannot be kept: the account still has the product.
    if (res.error === "signin") {
      document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; Path=/`;
      if (saved) return "signin";
      return toggleWishlist(variantId, saved);
    }
    return res.error === "full" ? "full" : "error";
  }
  taps++;
  apply(res.variant_ids);
  return saved ? "removed" : "added";
}

export type SaveOutcome = "saved" | "full" | "error";

/**
 * Makes sure `variantId` is on this shopper's list (issue 912, the cart's "Move to wishlist"):
 * unlike `toggleWishlist`, a product that is already saved stays saved.
 */
export async function saveToWishlist(variantId: string): Promise<SaveOutcome> {
  if (current === null) await refreshWishlist();
  if (current?.includes(variantId)) return "saved";
  const outcome = await toggleWishlist(variantId);
  // "removed" and "signin" cannot follow a check that the product was not saved; never report
  // them as saved.
  return outcome === "added" ? "saved" : outcome === "full" ? "full" : "error";
}
