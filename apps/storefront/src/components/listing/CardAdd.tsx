"use client";

import { Button } from "@technova/ui";
import { useActionState } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { safeAction } from "../../lib/safe-action.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

/**
 * The product card's Add to Cart (the least the product sells, usually 1; 2:256, "Add" on phones 198:10605). A plain form
 * posting to the server action, so it works by tap, click and keyboard; the cart drawer opens
 * after the add. Cards from the search index have no variant id: the action finds the product's
 * variant from `productId`. The texts come in as props.
 */
export function CardAdd({
  productId,
  variantId,
  quantity = 1,
  label,
  shortLabel,
  ariaLabel,
  errorLabel,
  stockLabel,
  addedLabel,
  tall = false,
}: {
  productId: string;
  variantId?: string | undefined;
  /** The least the product sells: 1, or the minimum length of a cable sold by the metre. */
  quantity?: number | undefined;
  /** "Add to Cart" (from md up). */
  label: string;
  /** "Add" (phones). */
  shortLabel: string;
  /** "Add to Cart: {title}": starts with the visible words, and tells the cards apart. */
  ariaLabel: string;
  errorLabel: string;
  /** Fewer in stock than the cart would then hold. */
  stockLabel: string;
  /** Spoken after an add: the drawer says it too, but its script may be late or fail (issue 1098). */
  addedLabel: string;
  /**
   * Phones: a real 44 px button instead of 40 px with a larger hit area. For cards in a row that
   * scrolls sideways: the tap-target check (e2e) cannot measure enlarged hit areas there.
   */
  tall?: boolean;
}) {
  const [state, action, pending] = useActionState<AddToCartState, FormData>(
    safeAction(addToCart, () => ({ status: "error" })),
    {
      status: "idle",
    },
  );
  return (
    // `relative` keeps the hidden status text inside the card: in a row that scrolls sideways it
    // would widen the page.
    <form action={action} className="relative flex min-w-0 flex-1 flex-col gap-1">
      {variantId ? (
        <input type="hidden" name="variant_id" value={variantId} />
      ) : (
        <input type="hidden" name="product_id" value={productId} />
      )}
      <input type="hidden" name="quantity" value={quantity} />
      <Button
        type="submit"
        block
        loading={pending}
        aria-label={ariaLabel}
        // 40 px high as drawn, on phones too; `tap-target` keeps the 44 px hit area there.
        {...(tall ? {} : { className: "tap-target max-md:min-h-10!" })}
      >
        <span className="md:hidden">{shortLabel}</span>
        <span className="max-md:hidden">{label}</span>
      </Button>
      <span role="alert" className="text-caption text-status-danger-text empty:hidden">
        {state.status === "error" ? (state.stock ? stockLabel : errorLabel) : ""}
      </span>
      <span role="status" className="sr-only">
        {state.status === "added" ? addedLabel : ""}
      </span>
      <CartDrawer state={state} />
    </form>
  );
}
