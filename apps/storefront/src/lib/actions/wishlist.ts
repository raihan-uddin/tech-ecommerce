"use server";

import { FetchError } from "@medusajs/js-sdk";
import { backendClientHeaders } from "../backend-headers.ts";
import { medusa } from "../medusa.ts";

// Wishlist changes for a signed-in customer (issue 196), called by the hearts in the browser.
// The backend scopes every call to the session's customer. Guests' lists never reach here: they
// stay in the browser until sign-in (lib/wishlist-store.ts).

export type WishlistResult =
  | { variant_ids: string[] }
  /** signin: no session; full: 100 items; missing: not a published product; failed: anything else. */
  | { error: "signin" | "full" | "missing" | "failed" };

const PATH = "/store/customers/me/wishlist";
const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
/** The backend's WishlistFullError message ("A wishlist holds up to 100 products"). */
const FULL = /wishlist holds up to/i;

async function call(path: string, init: { method: "POST" | "DELETE"; body?: object }) {
  try {
    const { items } = await medusa().client.fetch<{ items: { variant_id: string }[] }>(path, {
      ...init,
      headers: await backendClientHeaders(),
    });
    return { variant_ids: items.map((i) => i.variant_id) };
  } catch (err) {
    const status = err instanceof FetchError ? err.status : undefined;
    if (status === 401 || status === 403) return { error: "signin" as const };
    if (status === 404) return { error: "missing" as const };
    // Only the backend's "full" answer (a heart on a list of 100); other 400s are failures.
    if (status === 400 && FULL.test((err as Error).message)) return { error: "full" as const };
    console.error("wishlist change failed", err);
    return { error: "failed" as const };
  }
}

/** Saves variants (a heart, or a guest list merged after sign-in; up to 50 per call). */
export async function addToWishlist(variantIds: string[]): Promise<WishlistResult> {
  const ids = Array.isArray(variantIds)
    ? variantIds.filter((id) => typeof id === "string" && SAFE_ID.test(id)).slice(0, 50)
    : [];
  if (!ids.length) return { error: "missing" };
  return call(PATH, { method: "POST", body: { variant_ids: ids } });
}

export async function removeFromWishlist(variantId: string): Promise<WishlistResult> {
  if (typeof variantId !== "string" || !SAFE_ID.test(variantId)) return { error: "missing" };
  return call(`${PATH}/${variantId}`, { method: "DELETE" });
}

export type PriceAlertResult =
  | { on: boolean }
  /** email: the account has no email; off: the shop turned alerts off; failed: anything else. */
  | { error: "signin" | "email" | "off" | "failed" };

/**
 * The wishlist item's price-drop switch (issue 196): on = a price alert at today's price minus
 * ৳1 to the account's email (the backend picks both), off = that alert cancelled.
 */
export async function setWishlistPriceAlert(
  variantId: string,
  on: boolean,
  locale: string,
): Promise<PriceAlertResult> {
  if (typeof variantId !== "string" || !SAFE_ID.test(variantId)) return { error: "failed" };
  try {
    await medusa().client.fetch(`${PATH}/${variantId}/price-alert`, {
      method: on ? "POST" : "DELETE",
      ...(on ? { body: { locale: locale === "bn" ? "bn" : "en" } } : {}),
      headers: await backendClientHeaders(),
    });
    return { on };
  } catch (err) {
    const status = err instanceof FetchError ? err.status : undefined;
    const message = err instanceof Error ? err.message : "";
    if (status === 401 || status === 403) return { error: "signin" };
    if (status === 400 && /email/i.test(message)) return { error: "email" };
    if (status === 400 && /turned off/i.test(message)) return { error: "off" };
    console.error("wishlist price alert failed", err);
    return { error: "failed" };
  }
}
