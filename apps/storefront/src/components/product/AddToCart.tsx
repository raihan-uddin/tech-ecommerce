"use client";

import { Button, QuantityStepper } from "@technova/ui";
import type { Locale } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { safeAction } from "../../lib/safe-action.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";
import { StickyBuyBar, type StickyProduct } from "./StickyBuyBar.tsx";
import { useReportAdding } from "./Variants.tsx";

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
  /** Fewer in stock than the cart would then hold. */
  stock: string;
}

/**
 * Quantity + Buy now + Add to cart (T-03 198:3441). A plain form posting to a server action, so it
 * also works before hydration; once hydrated, a successful add opens the cart drawer (#200). Buy
 * now (issue 170) is the same form with `intent=buy`: the action adds the line and then redirects
 * to the checkout. The same form is submitted from the sticky bars: on phones a bar with the two
 * buttons (TM-03 198:11080); on tablets and desktop a bar that appears once the buttons have
 * scrolled away (F-03b; issue 176) and also shows the price passed as `stickyPrice`.
 */
export function AddToCart({
  variantId,
  min = 1,
  step = 1,
  max,
  locale,
  cartHref,
  labels,
  stickyPrice,
  sticky,
}: {
  variantId: string;
  /** Sold by the metre: the least a line can hold and what a press adds (issue 840). */
  min?: number;
  step?: number;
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
  const [state, action, pending] = useActionState<AddToCartState, FormData>(
    safeAction(addToCart, () => ({ status: "error" })),
    {
      status: "idle",
    },
  );
  // While this submit is in flight the option chips ignore input, so this form stays mounted
  // and the finished add can open the drawer (issue 1049). Outside a variant page this is a no-op.
  const reportAdding = useReportAdding();
  useEffect(() => {
    reportAdding(pending);
    return () => reportAdding(false);
  }, [pending, reportAdding]);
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
      {/* Phones (TM-03): no inline quantity or buttons; the sticky bar adds one and the cart
          changes the quantity. The quantity field stays in the form (the least the product
          sells, usually 1) at every width. */}
      <form
        ref={form}
        id={formId}
        action={action}
        className="flex flex-col gap-3 max-md:hidden md:max-lg:col-start-2 md:max-lg:row-start-5 md:max-lg:in-data-variants:row-start-6"
      >
        <input type="hidden" name="variant_id" value={variantId} />
        <input type="hidden" name="locale" value={locale} />
        {/* Tablets (TT-03 255:33052): Add to Cart, then Buy Now, no quantity. Its own HTML, so
            the tab order is the order on screen. */}
        <div className="hidden gap-2.5 md:max-lg:flex">
          <Button {...add} size="lg" className="min-w-0 flex-1">
            {labels.addToCart}
          </Button>
          <Button {...buy} size="lg" className="min-w-0 flex-1">
            {labels.buyNow}
          </Button>
        </div>
        <div className="hidden flex-wrap items-center gap-3 lg:flex">
          <div className="flex items-center gap-2">
            <QuantityStepper
              name="quantity"
              label={labels.quantity}
              decreaseLabel={labels.decrease}
              increaseLabel={labels.increase}
              min={min}
              step={step}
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
      </form>
      {/* Outside the form, so phones (no inline form) still see and hear the result. */}
      <p role="status" className="text-body empty:hidden md:max-lg:col-span-2">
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
          <span className="text-status-danger-text">
            {state.stock ? labels.stock : labels.error}
          </span>
        ) : null}
      </p>
      <CartDrawer state={state} />

      <StickyBuyBar anchor={form} product={sticky}>
        <div className="shrink-0">{stickyPrice}</div>
        <Button {...add} form={formId} className="tap-target shrink-0">
          {labels.addToCart}
        </Button>
        <Button {...buy} form={formId} className="tap-target shrink-0">
          {labels.buyNow}
        </Button>
      </StickyBuyBar>

      {/* Phones: sticky buy bar (TM-03 198:11080): two equal buttons, no price. The bottom
          navigation is hidden on this page, so the bar sits on the screen edge, above the home
          indicator. Tablets have the buttons beside the photo (TT-03) and, once those scroll
          away, the bar above. */}
      <div
        data-sticky-cta
        className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-line-default bg-surface-card px-gutter pt-3 pb-[max(--spacing(3),env(safe-area-inset-bottom))] md:hidden"
      >
        <Button {...add} form={formId} size="lg" className="min-w-0 flex-1">
          {labels.addToCart}
        </Button>
        <Button {...buy} form={formId} size="lg" className="min-w-0 flex-1">
          {labels.buyNow}
        </Button>
      </div>
    </>
  );
}
