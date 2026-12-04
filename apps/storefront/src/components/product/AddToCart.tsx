"use client";

import { Button, QuantityStepper } from "@technova/ui";
import type { Locale } from "next-intl";
import { useActionState, useId, useRef, useState, type ReactNode } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";
import { StickyBuyBar, type StickyProduct } from "./StickyBuyBar.tsx";

export interface AddToCartLabels {
  quantity: string;
  decrease: string;
  increase: string;
  /** "metres" next to the stepper for per-metre products; omitted otherwise. */
  unit?: string;
  addToCart: string;
  buyNow: string;
  added: string;
  viewCart: string;
  error: string;
}

/**
 * Quantity + Buy now + Add to cart (T-03 198:3441). A plain form posting to a server action, so it
 * also works before hydration; once hydrated, a successful add opens the cart drawer (#200). Buy
 * now (issue 170) is the same form with `intent=buy`: the action adds the line and then redirects
 * to the checkout. The same form is submitted from the sticky bars: on phones above the bottom
 * navigation (M06 30:14923), on desktop once the buy box has scrolled away (F-03b; issue 176).
 * Both show the price passed as `stickyPrice`.
 */
export function AddToCart({
  variantId,
  max,
  locale,
  cartHref,
  labels,
  stickyPrice,
  sticky,
}: {
  variantId: string;
  /** Available units (quantity is capped at stock); undefined when stock is not tracked. */
  max: number | undefined;
  /** For the checkout URL after Buy now. */
  locale: Locale;
  cartHref: string;
  labels: AddToCartLabels;
  stickyPrice: ReactNode;
  sticky: StickyProduct;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState<AddToCartState, FormData>(addToCart, {
    status: "idle",
  });
  // Which button was pressed, so the spinner shows on that one.
  const [buying, setBuying] = useState(false);
  const add = {
    type: "submit",
    loading: pending && !buying,
    disabled: pending && buying,
    onClick: () => setBuying(false),
  } as const;
  const buy = {
    type: "submit",
    name: "intent",
    value: "buy",
    variant: "accent",
    loading: pending && buying,
    disabled: pending && !buying,
    onClick: () => setBuying(true),
  } as const;
  return (
    <>
      <form ref={form} id={formId} action={action} className="flex flex-col gap-3">
        <input type="hidden" name="variant_id" value={variantId} />
        <input type="hidden" name="locale" value={locale} />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <QuantityStepper
              name="quantity"
              label={labels.quantity}
              decreaseLabel={labels.decrease}
              increaseLabel={labels.increase}
              max={max ?? 99}
              size="lg"
            />
            {labels.unit ? (
              <span className="text-body text-fg-secondary">{labels.unit}</span>
            ) : null}
          </div>
          {/* T-03 198:3449, 198:3450: Buy Now first, then Add to Cart, equal widths, no icon. */}
          <Button {...buy} size="lg" className="min-w-36 flex-1">
            {labels.buyNow}
          </Button>
          <Button {...add} size="lg" className="min-w-36 flex-1">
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

      <StickyBuyBar anchor={form} product={sticky}>
        <div className="shrink-0">{stickyPrice}</div>
        <Button {...add} form={formId} className="shrink-0">
          {labels.addToCart}
        </Button>
        <Button {...buy} form={formId} className="shrink-0">
          {labels.buyNow}
        </Button>
      </StickyBuyBar>

      {/* Phones: sticky CTA above the bottom navigation (h-16). */}
      <div
        data-sticky-cta
        className="fixed inset-x-0 bottom-16 z-30 md:bottom-0 flex items-center gap-2 border-t border-line-default bg-surface-card px-gutter py-2.5 shadow-sticky lg:hidden"
      >
        <div className="min-w-0 flex-1">{stickyPrice}</div>
        <Button {...add} form={formId} className="shrink-0 px-3">
          {labels.addToCart}
        </Button>
        <Button {...buy} form={formId} className="shrink-0 px-3">
          {labels.buyNow}
        </Button>
      </div>
    </>
  );
}
