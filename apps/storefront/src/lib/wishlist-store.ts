// The wishlist store in the browser (issue 196): see lib/wishlist.ts for where lists are kept.
// The header count and every heart subscribe here; a heart tap publishes the new list at once.

import { addToWishlist, removeFromWishlist, type WishlistResult } from "./actions/wishlist.ts";
import { SIGNED_IN_COOKIE } from "./signed-in.ts";
import { batches, GUEST_KEY, parseGuestList, toggleGuest, WISHLIST_MAX } from "./wishlist.ts";
import { settle } from "./safe-action.ts";

export const WISHLIST_CHANGED = "tn-wishlist";
/** Products saved before sign-in did not fit on the account's list; `detail` is how many. */
export const WISHLIST_LEFT = "tn-wishlist-left";
/** Said once per browser session, not on every page. */
const LEFT_TOLD = "tn-wishlist-left-told";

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
 * Products of the guest list are waiting for room on the account's list. They are not tried
 * again on every page: only after a product was removed, or when the shop is opened again.
 */
let waitingForRoom = false;

/** Tells the customer, once per browser session, that `count` products did not fit. */
function tellLeft(count: number) {
  try {
    if (!count) return window.sessionStorage.removeItem(LEFT_TOLD);
    if (window.sessionStorage.getItem(LEFT_TOLD)) return;
    window.sessionStorage.setItem(LEFT_TOLD, "1");
  } catch {
    // Storage blocked: said on each try, which `waitingForRoom` keeps rare.
    if (!count) return;
  }
  window.dispatchEvent(new CustomEvent(WISHLIST_LEFT, { detail: count }));
}

/**
 * Loads the list: the guest's from storage, or the account's. A guest list left from before
 * sign-in is merged into the account first (the backend fills the room left up to 100), and
 * storage is cleared after the attempt, so it is not tried again on every page. It is kept when
 * the products are not on the account (issue 2113): the backend did not answer (down, offline),
 * the session had ended, or the account's list was full. Then what did not fit stays, the
 * customer is told, and it is added once there is room.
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
      /** What the merge was answered: `kept` = the products stay in the browser as they are. */
      let merge: "done" | "kept" | "full" = "done";
      for (const ids of batches(guest)) {
        const res = await addToWishlist(ids);
        if (!("error" in res)) continue;
        if (res.error === "signin") {
          // The flag cookie was stale: this is a guest, and the list is still theirs.
          document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; Path=/`;
          loadedSignedIn = false;
          apply(guest);
          return;
        }
        if (res.error === "failed") merge = "kept";
        else if (res.error === "full" && merge === "done") merge = "full";
      }
      const before = taps;
      const res = await fetch("/api/wishlist", { cache: "no-store" });
      const data = res.ok ? ((await res.json()) as { variant_ids?: unknown }) : {};
      const account = Array.isArray(data.variant_ids) ? data.variant_ids.map(String) : null;
      if (guest.length && merge !== "kept") {
        // On a full list, what is not on the account stays here. Without the account's list
        // nobody knows what that is: after "full" everything stays.
        const full = merge === "full" || (account?.length ?? 0) >= WISHLIST_MAX;
        const left = full ? guest.filter((id) => !account?.includes(id)) : [];
        writeGuest(left);
        waitingForRoom = left.length > 0;
        tellLeft(left.length);
      }
      if (account) {
        // A heart was tapped while this was on its way: that answer is the newer list.
        if (taps === before) apply(account);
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
  if (!signedIn() || loadedSignedIn !== true || (readGuest().length && !waitingForRoom)) {
    return refreshWishlist();
  }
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
  // Room was made: the next page tries the products that are waiting for it.
  if (saved) waitingForRoom = false;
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
