"use client";

import { Button } from "@technova/ui";
import { useActionState } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

/** One-tap "Add" (quantity 1) for the similar-in-stock rows (S-02 235:10526). */
export function QuickAdd({
  variantId,
  label,
  addedLabel,
  ariaLabel,
}: {
  variantId: string;
  label: string;
  addedLabel: string;
  /** "Add {title} to cart": the visible "Add" alone is ambiguous in a list. */
  ariaLabel: string;
}) {
  const [state, action, pending] = useActionState<AddToCartState, FormData>(addToCart, {
    status: "idle",
  });
  return (
    <form action={action} className="relative shrink-0">
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="quantity" value="1" />
      <Button type="submit" loading={pending} aria-label={ariaLabel}>
        {state.status === "added" ? addedLabel : label}
      </Button>
      <span role="status" className="sr-only">
        {state.status === "added" ? addedLabel : ""}
      </span>
      <CartDrawer state={state} />
    </form>
  );
}
