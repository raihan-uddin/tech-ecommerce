import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { Badge } from "./Badge.tsx";
import { Price, type CompareAtProps } from "./Price.tsx";
import { StockBadge, type StockState } from "./StockBadge.tsx";

/** Card image file. It is decorative (alt=""): the title link already names the product. */
export interface ProductCardImage {
  src: string;
  width?: number;
  height?: number;
}

export type ProductCardProps = CompareAtProps & {
  /** Product page URL. The whole card is one link target (stretched title link). */
  href: string;
  /** Full product name; clamped to 3 lines (model number stays in the first lines). */
  title: string;
  /** An image file, or a ReactNode (e.g. next/image with alt="") that fills the 101:85 frame. */
  image: ProductCardImage | ReactNode;
  /** Up to 3 key specs, one line each. */
  specs?: readonly string[];
  /**
   * Cash price, or null for a call-for-price product (ADR 0008 §4): the card then shows
   * `priceOnRequestLabel` instead, and no discount signals. The app passes no Add to cart action.
   */
  price: number | null;
  /** Translated "Call for price" text; required when `price` is null. */
  priceOnRequestLabel?: ReactNode;
  /** Translated unit after the price ("per metre"), for products sold by length. */
  priceUnit?: ReactNode;
  /**
   * Omitted when the stock is unknown (the backend sent no state): the card shows no stock line,
   * nothing is muted, and the app may still offer Add to cart.
   */
  stock?: StockState;
  /** Translated stock text ("In stock · official warranty", "Only 2 left — order soon"…); required with `stock`. */
  stockLabel?: ReactNode;
  /** Discount badge text, e.g. "-12%" / "১২% ছাড়"; shown only with a higher compareAt and in stock. */
  discountLabel?: string;
  /** Extra badges (New, Accent…) on the image; hidden when out of stock. */
  badges?: ReactNode;
  /** EMI line; pass it only when the EMI add-on flag is on. */
  emi?: ReactNode;
  /** Main action (client component), e.g. Add to Cart (in stock) or Notify me (out of stock). */
  action?: ReactNode;
  /** Secondary icon buttons (wishlist, compare): post-launch. */
  secondaryActions?: ReactNode;
  /**
   * A button over the photo (client component), e.g. Quick view (Figma 252:44627): desktop
   * pointers only, shown on card hover or when it has keyboard focus.
   */
  hoverAction?: ReactNode;
  /** Heading level of the title in the page outline. */
  headingLevel?: 2 | 3 | 4;
  className?: string;
};

function isImage(x: unknown): x is ProductCardImage {
  return typeof x === "object" && x !== null && "src" in x && !("props" in x);
}

/**
 * Product card (Figma 2:244 as used on 283:1159 and the stock states S-01
 * 235:9416): image → title → specs → price → stock → actions. 232 px wide in
 * the 5-column desktop grid; fills its grid cell. Server component.
 *
 * Out of stock (product-owner rule): muted image and price, and no discount
 * signals at all (no discount badge, no former price, no extra badges).
 */
export function ProductCard({
  href,
  title,
  image,
  specs = [],
  price,
  priceOnRequestLabel,
  priceUnit,
  compareAt,
  compareAtLabel,
  stock,
  stockLabel,
  discountLabel,
  badges,
  emi,
  action,
  secondaryActions,
  hoverAction,
  headingLevel = 3,
  className,
}: ProductCardProps) {
  const out = stock === "out_of_stock";
  const discounted = !out && price !== null && compareAt !== undefined && compareAt > price;
  const showBadges = !out && ((discounted && discountLabel) || badges);
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  return (
    <article
      className={cx(
        "group relative flex h-full flex-col gap-2.5 rounded-card border border-line-default bg-surface-card p-3.5 shadow-card",
        // ring only when the card's link has keyboard focus, not its buttons
        "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus-ring",
        className,
      )}
      data-stock={stock}
    >
      <div className="relative aspect-101/85 overflow-hidden rounded-md bg-surface-card">
        {/* Out of stock mutes the photo only: the "no photo" caption must keep its contrast. */}
        <div
          className={cx("flex size-full items-center justify-center", out && "[&_img]:opacity-55")}
        >
          {isImage(image) ? (
            <img
              src={image.src}
              alt=""
              width={image.width ?? 404}
              height={image.height ?? 340}
              loading="lazy"
              decoding="async"
              className="size-full object-contain"
            />
          ) : (
            image
          )}
        </div>
        {showBadges ? (
          <div className="absolute top-0 left-0 flex flex-wrap gap-1">
            {discounted && discountLabel ? <Badge variant="discount">{discountLabel}</Badge> : null}
            {badges}
          </div>
        ) : null}
        {hoverAction ? (
          // From lg up with a mouse: appears on hover; with a keyboard: when it takes focus.
          <div className="absolute inset-x-0 bottom-2 z-10 hidden justify-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 lg:[@media(hover:hover)]:flex">
            {hoverAction}
          </div>
        ) : null}
      </div>

      <H className="line-clamp-3 min-h-15 text-body font-medium text-fg-primary">
        <a
          href={href}
          className="outline-none after:absolute after:inset-0 after:rounded-card hover:text-brand-primary-text"
        >
          {title}
        </a>
      </H>

      {specs.length ? (
        <ul className="flex list-inside list-disc flex-col text-caption text-fg-secondary">
          {specs.slice(0, 3).map((s, i) => (
            <li key={i} className="truncate">
              {s}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-auto flex flex-col gap-1">
        {price === null ? (
          <span className="text-body font-semibold text-fg-primary">{priceOnRequestLabel}</span>
        ) : discounted ? (
          <Price amount={price} compareAt={compareAt!} compareAtLabel={compareAtLabel ?? ""} />
        ) : (
          <Price amount={price} muted={out} />
        )}
        {price !== null && priceUnit ? (
          <span className="text-caption text-fg-secondary">{priceUnit}</span>
        ) : null}
        {stock ? <StockBadge state={stock}>{stockLabel}</StockBadge> : null}
        {emi ? <p className="text-caption text-fg-muted">{emi}</p> : null}
      </div>

      {action || secondaryActions ? (
        <div className="relative z-10 flex flex-wrap items-center gap-2">
          {action}
          {secondaryActions}
        </div>
      ) : null}
    </article>
  );
}

/** Loading placeholder with the card's footprint (Figma 47:19601). Decorative. */
export function ProductCardSkeleton({ className }: { className?: string }) {
  const bar = "rounded-xs bg-line-default";
  return (
    <div
      aria-hidden
      className={cx(
        "flex h-full animate-pulse flex-col gap-2.5 rounded-card border border-line-default bg-surface-card p-3.5 motion-reduce:animate-none",
        className,
      )}
    >
      <div className={cx(bar, "aspect-101/85 w-full")} />
      <div className={cx(bar, "h-3 w-full")} />
      <div className={cx(bar, "h-3 w-3/4")} />
      <div className={cx(bar, "h-2.5 w-1/2")} />
      <div className={cx(bar, "h-4.5 w-2/5")} />
      <div className={cx(bar, "h-9 w-full")} />
    </div>
  );
}
