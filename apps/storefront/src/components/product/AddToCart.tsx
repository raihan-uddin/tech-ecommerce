"use client";

import { Button, QuantityStepper } from "@technova/ui";
import { IconCart } from "@technova/ui/icons";
import { useActionState, useId, type ReactNode } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

export interface AddToCartLabels {
  quantity: string;
  decrease: string;
  increase: string;
  /** "metres" next to the stepper for per-metre products; omitted otherwise. */
  unit?: string;
  addToCart: string;
  added: string;
  viewCart: string;
  error: string;
}

/**
 * Quantity + Add to cart (T-03 198:3441). A plain form posting to a server action, so it also
 * works before hydration; once hydrated, a successful add opens the cart drawer (#200). On phones the same form is submitted from a sticky bar above the bottom
 * navigation (M06 30:14923; issue 176), which shows the price passed as `stickyPrice`.
 */
export function AddToCart({
  variantId,
  max,
  cartHref,
  labels,
  stickyPrice,
}: {
  variantId: string;
  /** Available units (quantity is capped at stock); undefined when stock is not tracked. */
  max: number | undefined;
  cartHref: string;
  labels: AddToCartLabels;
  stickyPrice: ReactNode;
}) {
  const formId = useId();
  const [state, action, pending] = useActionState<AddToCartState, FormData>(addToCart, {
    status: "idle",
  });
  return (
    <>
      <form id={formId} action={action} className="flex flex-col gap-3">
        <input type="hidden" name="variant_id" value={variantId} />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <QuantityStepper
              name="quantity"
              label={labels.quantity}
              decreaseLabel={labels.decrease}
              increaseLabel={labels.increase}
              max={max ?? 99}
            />
            {labels.unit ? (
              <span className="text-body text-fg-secondary">{labels.unit}</span>
            ) : null}
          </div>
          <Button
            type="submit"
            size="lg"
            loading={pending}
            icon={<IconCart size={18} />}
            className="min-w-48 flex-1"
          >
            {labels.addToCart}
          </Button>
        </div>
        <p role="status" className="text-body empty:hidden">
          {state.status === "added" ? (
            <span className="text-status-success-text">
              {labels.added}{" "}
              <a
                href={cartHref}
                className="font-semibold text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                {labels.viewCart}
              </a>
            </span>
          ) : state.status === "error" ? (
            <span className="text-status-danger-text">{labels.error}</span>
          ) : null}
        </p>
      </form>
      <CartDrawer state={state} />

      {/* Phones: sticky CTA above the bottom navigation (h-16). */}
      <div
        data-sticky-cta
        className="fixed inset-x-0 bottom-16 z-30 flex items-center gap-3 border-t border-line-default bg-surface-card px-gutter py-2.5 shadow-sticky lg:hidden"
      >
        <div className="min-w-0 flex-1">{stickyPrice}</div>
        <Button
          type="submit"
          form={formId}
          loading={pending}
          icon={<IconCart size={18} />}
          className="shrink-0"
        >
          {labels.addToCart}
        </Button>
      </div>
    </>
  );
}
