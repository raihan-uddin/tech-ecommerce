"use server";

import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { backendClientHeaders } from "../backend-headers.ts";
import { getRegion } from "../data/regions.ts";
import { medusa } from "../medusa.ts";

// Minimal add-to-cart for the product page (Day 3). The cart page, drawer and checkout (Day 4)
// read the same cookie. Uncached: cart calls never go through storeGet's cache.

const CART_COOKIE = "tn_cart";
const MAX_QUANTITY = 999;

export type AddToCartState = { status: "idle" | "added" | "error" };

async function newCart(headers: Record<string, string>): Promise<string> {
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

export async function addToCart(_prev: AddToCartState, form: FormData): Promise<AddToCartState> {
  const variantId = form.get("variant_id");
  const quantity = Number(form.get("quantity") ?? 1);
  if (typeof variantId !== "string" || !variantId) return { status: "error" };
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    return { status: "error" };
  }
  const item = { variant_id: variantId, quantity };
  try {
    // The shopper's IP (per-shopper rate limit) and customer session, not the server's.
    const headers = await backendClientHeaders();
    const existing = (await cookies()).get(CART_COOKIE)?.value;
    try {
      await medusa().store.cart.createLineItem(
        existing ?? (await newCart(headers)),
        item,
        {},
        headers,
      );
    } catch (err) {
      // A cart that was completed or deleted: start a new one once.
      if (!(existing && err instanceof FetchError && err.status === 404)) throw err;
      await medusa().store.cart.createLineItem(await newCart(headers), item, {}, headers);
    }
    return { status: "added" };
  } catch (err) {
    console.error("add to cart failed", err);
    return { status: "error" };
  }
}
