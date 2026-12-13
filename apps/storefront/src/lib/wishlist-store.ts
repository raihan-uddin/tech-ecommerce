// The wishlist store in the browser (issue 196): see lib/wishlist.ts for where lists are kept.
// The header count and every heart subscribe here; a heart tap publishes the new list at once.

import { addToWishlist, removeFromWishlist, type WishlistResult } from "./actions/wishlist.ts";
import { SIGNED_IN_COOKIE } from "./signed-in.ts";
import { batches, GUEST_KEY, parseGuestList, toggleGuest } from "./wishlist.ts";

export const WISHLIST_CHANGED = "tn-wishlist";

let current: readonly string[] | null = null;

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

/**
 * Loads the list: the guest's from storage, or the account's. A guest list left from before
 * sign-in is merged into the account first, and storage is cleared once it was saved.
 */
export function refreshWishlist(): Promise<void> {
  if (refreshing) return refreshing;
  const run = (async () => {
    try {
      if (!signedIn()) {
        apply(readGuest());
        return;
      }
      const guest = readGuest();
      if (guest.length) {
        let merged = true;
        for (const ids of batches(guest)) {
          const res = await addToWishlist(ids);
          if ("error" in res && res.error !== "missing") merged = false;
        }
        if (merged) writeGuest([]);
      }
      const res = await fetch("/api/wishlist", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { variant_ids?: unknown };
      if (Array.isArray(data.variant_ids)) apply(data.variant_ids.map(String));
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

export type ToggleOutcome = "added" | "removed" | "full" | "error";

/** Saves or removes `variantId` for this shopper, and publishes the new list. */
export async function toggleWishlist(variantId: string): Promise<ToggleOutcome> {
  const saved = current?.includes(variantId) ?? false;
  if (!signedIn()) {
    const next = toggleGuest(readGuest(), variantId);
    if (!next) return "full";
    writeGuest(next);
    apply(next);
    return saved ? "removed" : "added";
  }
  let res: WishlistResult;
  try {
    res = saved ? await removeFromWishlist(variantId) : await addToWishlist([variantId]);
  } catch {
    return "error";
  }
  if ("error" in res) {
    // Signed out meanwhile: the flag cookie was stale; keep it as a guest item instead.
    if (res.error === "signin") {
      document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; Path=/`;
      return toggleWishlist(variantId);
    }
    return res.error === "full" ? "full" : "error";
  }
  apply(res.variant_ids);
  return saved ? "removed" : "added";
}
