import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { backendClientHeaders } from "./backend-headers.ts";
import type { ShortLine } from "./cart-view.ts";
import { isId } from "./id.ts";
import { medusa } from "./medusa.ts";

// The shopper's cart: id in an httpOnly cookie, read uncached on every request (never through
// storeGet's cache). The backend answers a customer's cart to that customer only (its
// src/lib/cart-owner.ts): once their session has ended, this browser's cart is refused.

export const CART_COOKIE = "tn_cart";

/** The id of the cart in this browser; a cookie that holds anything but an id is no cart. */
export async function cartId(): Promise<string | undefined> {
  const id = (await cookies()).get(CART_COOKIE)?.value;
  return isId(id) ? id : undefined;
}

/** The shopper's own cart has a payment open, seen before the backend was asked to change it. */
export class CartPaymentOpen extends Error {}

/**
 * Why the backend refuses this browser's cart, or null for any other error. "other": it is another
 * customer's, and `renewCart` (lib/cart-session.ts) makes one of the shopper's own with the same
 * products. "paying": the same, with a gateway payment open or taken: only the return page
 * (confirmPayment) goes on with it. "paid": that payment arrived and became the customer's order,
 * which is not shown here: the return page says so. "open": the shopper's own cart, which stays as
 * it is while its payment is open (issue 1887): the cart page says so and offers the ways on. The
 * SDK's error keeps the message, not the `code`.
 */
export function cartRefusal(err: unknown): "other" | "paying" | "paid" | "open" | null {
  if (err instanceof CartPaymentOpen) return "open";
  if (!(err instanceof FetchError) || err.status !== 409) return null;
  if (/belongs to another customer/i.test(err.message)) return "other";
  if (/payment for this cart was received/i.test(err.message)) return "paid";
  if (/online payment for this cart is open/i.test(err.message)) return "open";
  return /payment for this cart is in progress/i.test(err.message) ? "paying" : null;
}

/**
 * The backend knows no such cart: only then may a new one take its place (issue 2060). Any other
 * 404 (a proxy's, or a backend without the route) says nothing about the cart. The texts are those
 * of apps/backend src/lib/cart-owner.ts and of Medusa ("Cart with id: … not found", "Cart id not
 * found: …"): the SDK's error keeps no `code`.
 */
export const cartGone = (err: unknown) =>
  err instanceof FetchError &&
  err.status === 404 &&
  /^cart (with )?id\b.*not found/i.test(err.message);

/** Another customer's cart is refused for its payment, open or received: the payment return page takes over. */
export const hasPayment = (err: unknown) => ["paying", "paid"].includes(cartRefusal(err) ?? "");

/**
 * The cart for a page. A page cannot set cookies, so a refused cart goes through
 * /api/cart/renew, which can, and comes back here. `again`: see `getCart`.
 */
export async function pageCart(locale: string, page: "cart" | "checkout", again = false) {
  try {
    return await getCart(again);
  } catch (err) {
    if (!cartRefusal(err)) throw err;
    redirect(`/api/cart/renew?page=${page}&locale=${locale}`);
  }
}

/**
 * The open cart from the cookie, or null when there is none, it was deleted, or it is already
 * completed (an order was placed from it). Throws when it is refused (`cartRefusal`).
 *
 * `again`: the cart may have changed since this page read it. Next answers the same GET in one page
 * from the first answer, unless it has a `signal`.
 */
export async function getCart(again = false): Promise<HttpTypes.StoreCart | null> {
  const id = await cartId();
  if (!id) return null;
  try {
    // Default fields: items, shipping methods, payment collection, totals, metadata.
    const headers = await backendClientHeaders();
    const { cart } = again
      ? await medusa().client.fetch<HttpTypes.StoreCartResponse>(`/store/carts/${id}`, {
          headers,
          signal: new AbortController().signal,
        })
      : await medusa().store.cart.retrieve(id, {}, headers);
    return cart.completed_at ? null : cart;
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}

/**
 * The cart's lines there is too little stock for (issue 1775), never cached. None when it cannot
 * be read: the page then lets the shopper go on, and the checkout still refuses.
 */
export async function getShortLines(cartId: string): Promise<ShortLine[]> {
  try {
    const { lines } = await medusa().client.fetch<{ lines: ShortLine[] }>(
      `/store/carts/${encodeURIComponent(cartId)}/stock`,
      { method: "GET", headers: await backendClientHeaders() },
    );
    return lines;
  } catch (err) {
    unstable_rethrow(err);
    console.error("cart: stock not read", err);
    return [];
  }
}
