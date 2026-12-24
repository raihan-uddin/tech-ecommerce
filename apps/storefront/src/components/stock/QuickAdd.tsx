"use client";

import { Button } from "@technova/ui";
import { useActionState, type ReactNode } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { notify, safeAction } from "../../lib/safe-action.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

/**
 * One-tap "Add" (the least the product sells, usually 1) for the similar-in-stock rows (S-02 235:10534: 66 x 44). On tablets
 * the list is a row of cards and the button fills its card (S-07 252:16488).
 */
export function QuickAdd({
  variantId,
  quantity = 1,
  label,
  addedLabel,
  ariaLabel,
}: {
  variantId: string;
  /** The least the product sells: 1, or the minimum length of a cable sold by the metre. */
  quantity?: number | undefined;
  label: ReactNode;
  addedLabel: string;
  /** "Add {title} to cart": the visible "Add" alone is ambiguous in a list. */
  ariaLabel: string;
}) {
  const [state, action, pending] = useActionState<AddToCartState, FormData>(
    safeAction(addToCart, () => {
      // No room for a message in a row: the toast says it.
      notify("retry");
      return { status: "error" };
    }),
    {
      status: "idle",
    },
  );
  return (
    <form action={action} className="relative shrink-0 md:max-lg:mt-auto">
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="quantity" value={quantity} />
      <Button
        type="submit"
        size="cta-sm"
        // 66 wide as drawn, whatever the label's glyphs measure.
        className="min-w-16.5 md:max-lg:w-full"
        loading={pending}
        aria-label={ariaLabel}
      >
        {state.status === "added" ? addedLabel : label}
      </Button>
      <span role="status" className="sr-only">
        {state.status === "added" ? addedLabel : ""}
      </span>
      <CartDrawer state={state} />
    </form>
  );
}
