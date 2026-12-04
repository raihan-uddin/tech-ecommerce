"use client";

import { Button, buttonClasses, Modal, Price, StockBadge, type StockState } from "@technova/ui";
import { IconCart, IconCheck, IconEye } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

export interface QuickViewLabels {
  /** "Quick view": the visible button text. */
  open: string;
  /** "Quick view: {title}", the button's accessible name in a list of cards. */
  openFor: string;
  close: string;
  addToCart: string;
  buyNow: string;
  error: string;
  details: string;
}

export interface QuickViewProduct {
  title: string;
  href: string;
  /** The card's photo or placeholder, rendered by the server. */
  image: ReactNode;
  price: number | null;
  priceOnRequest: string;
  /** "per metre", for products sold by length (as on the product page). */
  priceUnit?: string;
  compareAt?: { amount: number; label: string };
  stock?: { state: StockState; label: string };
  specs: readonly string[];
  /** Set only when the product can be bought now (priced, not out of stock). */
  variantId?: string;
}

/**
 * Quick view (F-11 252:44627; issue 177): a button on the listing card (desktop with a mouse or
 * keyboard) opens the product's card data in a modal: photo, stock, price, key specs, Add to
 * cart, Buy now and a link to the full page. The URL does not change; the dialog traps focus,
 * closes with Esc and returns focus to the button (packages/ui Modal). The launch version reads
 * only what the listing already has: no gallery, rating or quantity (those are on the product
 * page).
 */
export function QuickView({
  product: p,
  locale,
  labels,
}: {
  product: QuickViewProduct;
  locale: Locale;
  labels: QuickViewLabels;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<AddToCartState, FormData>(addToCart, {
    status: "idle",
  });
  const [buying, setBuying] = useState(false);
  // Added: the cart drawer takes over (focus goes back to the button first, then into the drawer).
  useEffect(() => {
    if (state.status === "added") setOpen(false);
  }, [state]);
  return (
    <>
      <Button
        variant="secondary"
        icon={<IconEye size={16} />}
        aria-label={labels.openFor}
        aria-haspopup="dialog"
        className="shadow-card"
        onClick={() => setOpen(true)}
      >
        {labels.open}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        // Product text stays English on /bn at launch (HANDOFF §2).
        title={<span lang="en">{p.title}</span>}
        closeLabel={labels.close}
        className="md:max-w-200"
      >
        <div className="grid gap-6 md:grid-cols-2">
          <div className="aspect-101/85 overflow-hidden rounded-md bg-surface-card">{p.image}</div>
          <div className="flex min-w-0 flex-col gap-3.5">
            {p.stock ? (
              <StockBadge state={p.stock.state} className="font-semibold">
                {p.stock.label}
              </StockBadge>
            ) : null}
            <div className="flex flex-col gap-1">
              {p.price === null ? (
                <p className="text-h4 text-fg-primary">{p.priceOnRequest}</p>
              ) : p.compareAt ? (
                <Price
                  size="lg"
                  amount={p.price}
                  compareAt={p.compareAt.amount}
                  compareAtLabel={p.compareAt.label}
                />
              ) : (
                <Price size="lg" amount={p.price} muted={p.stock?.state === "out_of_stock"} />
              )}
              {p.price !== null && p.priceUnit ? (
                <span className="text-caption text-fg-secondary">{p.priceUnit}</span>
              ) : null}
            </div>
            {p.specs.length ? (
              <ul lang="en" className="flex flex-col gap-1.5">
                {p.specs.map((s) => (
                  <li key={s} className="flex items-start gap-2">
                    <IconCheck size={16} className="mt-0.5 shrink-0 text-status-success-text" />
                    {s}
                  </li>
                ))}
              </ul>
            ) : null}
            {p.variantId ? (
              <form action={action} className="flex flex-col gap-2.5">
                <input type="hidden" name="variant_id" value={p.variantId} />
                <input type="hidden" name="quantity" value="1" />
                <input type="hidden" name="locale" value={locale} />
                <Button
                  type="submit"
                  size="lg"
                  block
                  icon={<IconCart size={18} />}
                  loading={pending && !buying}
                  disabled={pending && buying}
                  onClick={() => setBuying(false)}
                >
                  {labels.addToCart}
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value="buy"
                  variant="accent"
                  size="lg"
                  block
                  loading={pending && buying}
                  disabled={pending && !buying}
                  onClick={() => setBuying(true)}
                >
                  {labels.buyNow}
                </Button>
                <p role="status" className="text-status-danger-text empty:hidden">
                  {state.status === "error" ? labels.error : null}
                </p>
              </form>
            ) : null}
            <a
              href={p.href}
              className={buttonClasses({ variant: "ghost", className: "self-start" })}
            >
              {labels.details} →
            </a>
          </div>
        </div>
      </Modal>
      <CartDrawer state={state} />
    </>
  );
}
