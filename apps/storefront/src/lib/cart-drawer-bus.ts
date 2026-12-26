// Adds announced to the one cart drawer (CartDrawerHost in the locale layout). Every Add to Cart
// form posts on its own; they all report here, so the shopper sees one drawer with the newest cart.

import type { AddToCartState } from "./actions/cart.ts";

export type AddedState = Extract<AddToCartState, { status: "added" }>;

const CART_ADDED = "tn-cart-added";

/** `null`: an add was refused, so what was said about the one before no longer fits. */
export function announceAdd(state: AddedState | null) {
  window.dispatchEvent(new CustomEvent<AddedState | null>(CART_ADDED, { detail: state }));
}

export function subscribeAdds(onAdd: (state: AddedState | null) => void): () => void {
  const listener = (e: Event) => onAdd((e as CustomEvent<AddedState | null>).detail);
  window.addEventListener(CART_ADDED, listener);
  return () => window.removeEventListener(CART_ADDED, listener);
}
