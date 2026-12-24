"use client";

import { useEffect, useRef } from "react";
import type { AddToCartState } from "../../lib/actions/cart.ts";
import { addedItem, itemsParams } from "../../lib/analytics.ts";
import { announceAdd } from "../../lib/cart-drawer-bus.ts";
import { track } from "../analytics/track.ts";

/** Opens the site's cart drawer (CartDrawerHost) after an add. Renders nothing itself. */
export function CartDrawer({ state }: { state: AddToCartState }) {
  // Each Add to Cart form only announces its add; the one drawer in the layout shows it, so several
  // adds never stack several drawers (owner's report, 5 Dec: Close and the stepper "did nothing"
  // because the drawer on top hid others, each with its own old copy of the cart).
  const lastAt = useRef(0);
  useEffect(() => {
    if (state.status === "error") announceAdd(null);
    if (state.status !== "added" || state.at === lastAt.current) return;
    lastAt.current = state.at;
    announceAdd(state);
    // GA4 (issue 552): the line this add touched and how much it added. A bundle add (no single
    // line) is reported by BoughtTogether, which knows its products.
    const item = addedItem(state.cart, state.addedLine);
    if (item) track("add_to_cart", itemsParams([item]));
  }, [state]);
  return null;
}
