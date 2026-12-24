import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { CART_COOKIE, cartRefusal } from "./cart.ts";
import { getRegion } from "./data/regions.ts";
import { medusa } from "./medusa.ts";

// The shopper's cart cookie, for server actions (moved from lib/actions/cart.ts for issue 925 so
// the quotation Accept action can use it too). Not a "use server" module: these helpers take
// headers and must never be callable from the browser.

export async function newCart(headers: Record<string, string>): Promise<string> {
  const region = await getRegion();
  const { cart } = await medusa().store.cart.create({ region_id: region.id }, {}, headers);
  await keepCart(cart.id);
  return cart.id;
}

async function keepCart(id: string) {
  (await cookies()).set(CART_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export interface RenewedCart {
  cart_id: string;
  /** Old line id → new line id, for a page that was open before. */
  lines: Record<string, string>;
  /** Lines that cannot be bought now. */
  skipped: number;
  /** The products cost something else than in the old cart. */
  total_changed: boolean;
}

/**
 * This browser holds a customer's cart but not (or no longer) their session: a new cart of the
 * shopper's own with the same products, and nothing else of the customer's. Throws the backend's
 * 409 while a payment for the old cart is in progress or was received (`hasPayment`), 404 when it
 * is gone.
 */
export async function renewCart(
  cartId: string,
  headers: Record<string, string>,
): Promise<RenewedCart> {
  const renewed = await medusa().client.fetch<RenewedCart>(
    `/store/carts/${encodeURIComponent(cartId)}/renew`,
    { method: "POST", headers },
  );
  await keepCart(renewed.cart_id);
  return renewed;
}

/** Runs `call` on the shopper's cart; refused as another customer's, once more on a renewed one. */
export async function onOwnCart<T>(
  cartId: string,
  headers: Record<string, string>,
  call: (cartId: string, line: (id: string) => string) => Promise<T>,
): Promise<T> {
  try {
    return await call(cartId, (id) => id);
  } catch (err) {
    if (cartRefusal(err) !== "other") throw err;
    const { cart_id, lines } = await renewCart(cartId, headers);
    return call(cart_id, (id) => lines[id] ?? id);
  }
}

/** The shopper's cart if it can still take lines, else a new one (decided once, before any add). */
export async function usableCart(headers: Record<string, string>): Promise<string> {
  const existing = (await cookies()).get(CART_COOKIE)?.value;
  if (existing) {
    try {
      const cart = await onOwnCart(
        existing,
        headers,
        async (id) => (await medusa().store.cart.retrieve(id, {}, headers)).cart,
      );
      if (!cart.completed_at) return cart.id;
    } catch (err) {
      // Gone (completed, paid or deleted): start a new one. Anything else is a real failure.
      if (!(err instanceof FetchError && err.status === 404) && cartRefusal(err) !== "paid") {
        throw err;
      }
    }
  }
  return newCart(headers);
}
