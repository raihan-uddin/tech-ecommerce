import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import { cookies } from "next/headers";
import { backendClientHeaders } from "./backend-headers.ts";
import { medusa } from "./medusa.ts";

// The shopper's cart: id in an httpOnly cookie, read uncached on every request (never through
// storeGet's cache). Guest carts only at launch; merging into a customer cart comes with accounts.

export const CART_COOKIE = "tn_cart";

/**
 * The open cart from the cookie, or null when there is none, it was deleted, or it is already
 * completed (an order was placed from it).
 */
export async function getCart(): Promise<HttpTypes.StoreCart | null> {
  const id = (await cookies()).get(CART_COOKIE)?.value;
  if (!id) return null;
  try {
    // Default fields: items, shipping methods, payment collection, totals, metadata.
    const { cart } = await medusa().store.cart.retrieve(id, {}, await backendClientHeaders());
    return cart.completed_at ? null : cart;
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}
