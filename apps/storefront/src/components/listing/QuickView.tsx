"use client";

import {
  Button,
  buttonClasses,
  ButtonLink,
  cx,
  Modal,
  Price,
  QuantityStepper,
  Rating,
  StockBadge,
  type StockState,
} from "@technova/ui";
import { IconCart, IconCheck, IconEye } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import Image from "next/image";
import { useActionState, useEffect, useState, useTransition, type ReactNode } from "react";
import { addToCart, type AddToCartState } from "../../lib/actions/cart.ts";
import { productPhotos, type QuickViewFacts } from "../../lib/actions/product.ts";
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
  quantity: string;
  decrease: string;
  increase: string;
  /** Names the thumbnail row ("Product photos"). */
  photos: string;
  /** "Show photo {n}": `{n}` is replaced with the photo's number. */
  showPhoto: string;
  /** "Choose Options", for a product with several variants. */
  chooseOptions: string;
}

export interface QuickViewProduct {
  title: string;
  href: string;
  /** For the rest of the photos, read when the dialog opens. */
  handle: string;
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
  /** Units left when stock is low: the most the stepper allows. */
  max?: number;
  /** A cable sold by the metre: the least it sells and the stepper's step (issue 840). */
  min?: number;
  step?: number;
  /** Buyable, with several variants: the choice is made on the product page, never here. */
  hasOptions?: boolean;
}

/**
 * Quick view (F-11 252:44627; issue 177): a button on the listing card (desktop with a mouse or
 * keyboard) opens the product's card data in a modal: photos with thumbnails, stock, price, key
 * specs, quantity, Add to cart, Buy now and a link to the full page. The URL does not change; the
 * dialog traps focus, closes with Esc and returns focus to the button (packages/ui Modal). The
 * other photos and the star rating (issue 849) are read when the dialog first opens. No EMI line:
 * the product page has none until the EMI add-on exists (#450). A product with several variants
 * links to its page instead of adding (issue 849).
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
  // Every photo of the product, once the dialog has opened; the card's own photo until then.
  const [photos, setPhotos] = useState<string[] | null>(null);
  // The card's cap until the product answers. The index has no unit count, so a low-stock
  // product's cap arrives with its photos (issue 1049).
  const [cap, setCap] = useState(p.max);
  const [current, setCurrent] = useState(0);
  // The product page's stars, read with the photos (issue 849); none until then or without reviews.
  const [rating, setRating] = useState<QuickViewFacts["rating"]>();
  const [, startLoading] = useTransition();
  const show = () => {
    setOpen(true);
    // A failed request (backend blip, or a stale action id after a deploy) must not throw into
    // the error boundary and replace the grid: keep the card's own photo instead.
    if (!photos)
      startLoading(async () => {
        try {
          const facts = await productPhotos(p.handle, locale);
          setPhotos(facts.images);
          if (facts.max !== undefined) setCap(facts.max);
          if (facts.rating) setRating(facts.rating);
        } catch {
          setPhotos([]);
        }
      });
  };
  // The product page's photo list once loaded (its first photo can differ from the card's);
  // the card's own photo until then, or when the list is empty.
  const photo = photos?.[current];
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
        className="bg-surface-card! shadow-card"
        onClick={show}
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
          <div className="flex min-w-0 flex-col gap-2.5">
            <div className="aspect-101/85 overflow-hidden rounded-md bg-surface-card">
              {photo ? (
                <Image
                  src={photo}
                  alt=""
                  width={808}
                  height={680}
                  sizes="(min-width: 48rem) 368px, 90vw"
                  unoptimized={photo.endsWith(".svg")}
                  className="size-full object-contain"
                />
              ) : (
                p.image
              )}
            </div>
            {/* Thumbnails (252:44634): 98 x 72, the photo on show has the primary border. */}
            {photos && photos.length > 1 ? (
              <ul aria-label={labels.photos} className="flex flex-wrap gap-2">
                {photos.map((src, i) => (
                  <li key={src}>
                    <button
                      type="button"
                      aria-label={labels.showPhoto.replace("{n}", String(i + 1))}
                      aria-current={i === current ? "true" : undefined}
                      onClick={() => setCurrent(i)}
                      className={cx(
                        "block h-18 w-24.5 overflow-hidden rounded-md border bg-surface-card p-1",
                        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                        i === current ? "border-2 border-brand-primary" : "border-line-default",
                      )}
                    >
                      <Image
                        src={src}
                        alt=""
                        width={196}
                        height={144}
                        sizes="98px"
                        unoptimized={src.endsWith(".svg")}
                        className="size-full object-contain"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-3.5">
            {rating ? (
              // F-11 252:44627: stars and the review count, linking to the product page's reviews.
              <a
                href={`${p.href}#product-specs`}
                className="self-start rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                data-testid="quick-view-rating"
              >
                <Rating value={rating.average} count={rating.count} label={rating.label} />
              </a>
            ) : null}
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
                <input type="hidden" name="locale" value={locale} />
                {/* 252:44669: the stepper, then Add to Cart over the rest of the row. */}
                <div className="flex items-center gap-2.5">
                  <QuantityStepper
                    name="quantity"
                    label={labels.quantity}
                    decreaseLabel={labels.decrease}
                    increaseLabel={labels.increase}
                    min={p.min ?? 1}
                    step={p.step ?? 1}
                    max={cap ?? (p.priceUnit ? 999 : 99)}
                    size="lg"
                  />
                  <Button
                    type="submit"
                    size="lg"
                    icon={<IconCart size={18} />}
                    loading={pending && !buying}
                    disabled={pending && buying}
                    onClick={() => setBuying(false)}
                    className="min-w-0 flex-1"
                  >
                    {labels.addToCart}
                  </Button>
                </div>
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
            ) : p.hasOptions ? (
              <ButtonLink href={p.href} size="lg" block>
                {labels.chooseOptions}
              </ButtonLink>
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
