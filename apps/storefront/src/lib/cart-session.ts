import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { CART_COOKIE } from "./cart.ts";
import { getRegion } from "./data/regions.ts";
import { medusa } from "./medusa.ts";

// The shopper's cart cookie, for server actions (moved from lib/actions/cart.ts for issue 925 so
// the quotation Accept action can use it too). Not a "use server" module: these helpers take
// headers and must never be callable from the browser.

export async function newCart(headers: Record<string, string>): Promise<string> {
  const region = await getRegion();
  const { cart } = await medusa().store.cart.create({ region_id: region.id }, {}, headers);
  (await cookies()).set(CART_COOKIE, cart.id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return cart.id;
}

/** The shopper's cart if it can still take lines, else a new one (decided once, before any add). */
export async function usableCart(headers: Record<string, string>): Promise<string> {
  const existing = (await cookies()).get(CART_COOKIE)?.value;
  if (existing) {
    try {
      const { cart } = await medusa().store.cart.retrieve(existing, {}, headers);
      if (!cart.completed_at) return existing;
    } catch (err) {
      // Gone (completed or deleted): start a new one. Anything else is a real failure.
      if (!(err instanceof FetchError && err.status === 404)) throw err;
    }
  }
  return newCart(headers);
}
