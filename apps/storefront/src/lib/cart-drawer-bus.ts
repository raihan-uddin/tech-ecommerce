// Adds announced to the one cart drawer (CartDrawerHost in the locale layout). Every Add to Cart
// form posts on its own; they all report here, so the shopper sees one drawer with the newest cart.

import type { AddToCartState } from "./actions/cart.ts";

export type AddedState = Extract<AddToCartState, { status: "added" }>;

const CART_ADDED = "tn-cart-added";

export function announceAdd(state: AddedState) {
  window.dispatchEvent(new CustomEvent<AddedState>(CART_ADDED, { detail: state }));
}

export function subscribeAdds(onAdd: (state: AddedState) => void): () => void {
  const listener = (e: Event) => onAdd((e as CustomEvent<AddedState>).detail);
  window.addEventListener(CART_ADDED, listener);
  return () => window.removeEventListener(CART_ADDED, listener);
}
