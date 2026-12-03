import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { Badge } from "./Badge.tsx";
import { Price } from "./Price.tsx";
import { StockBadge, type StockState } from "./StockBadge.tsx";

export interface ProductCardImage {
  src: string;
  alt: string;
  width?: number;
  height?: number;
}

export interface ProductCardProps {
  /** Product page URL. The whole card is one link target (stretched title link). */
  href: string;
  /** Full product name; clamped to 3 lines (model number stays in the first lines). */
  title: string;
  /** An <img> description, or a ReactNode (e.g. next/image) that fills the 101:85 frame. */
  image: ProductCardImage | ReactNode;
  /** Up to 3 key specs, one line each. */
  specs?: readonly string[];
  price: number;
  /** Real former price. Hidden when out of stock (no discount signals on OOS items). */
  compareAt?: number | undefined;
  stock: StockState;
  /** Units left (low stock text). */
  stockQty?: number | undefined;
  /** Translated stock text; defaults to English. */
  stockLabel?: ReactNode;
  /** Discount badge text, e.g. "-12%" / "১২% ছাড়"; shown only with a higher compareAt and stock. */
  discountLabel?: string;
  /** Extra badges (New, Accent…) on the image. */
  badges?: ReactNode;
  /** EMI line; pass it only when the EMI add-on flag is on. */
  emi?: ReactNode;
  /** Main action (client component), e.g. Add to Cart (in stock) or Notify me (out of stock). */
  action?: ReactNode;
  /** Secondary icon buttons (wishlist, compare): post-launch. */
  secondaryActions?: ReactNode;
  compareAtLabel?: string;
  /** Heading level of the title in the page outline. */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

function isImage(x: unknown): x is ProductCardImage {
  return typeof x === "object" && x !== null && "src" in x && "alt" in x;
}

/**
 * Product card (Figma 2:244 as used on 283:1159 and the stock states S-01
 * 235:9416): image → title → specs → price → stock → actions. 232 px wide in
 * the 5-column desktop grid; fills its grid cell. Server component.
 */
export function ProductCard({
  href,
  title,
  image,
  specs = [],
  price,
  compareAt,
  stock,
  stockQty,
  stockLabel,
  discountLabel,
  badges,
  emi,
  action,
  secondaryActions,
  compareAtLabel,
  headingLevel = 3,
  className,
}: ProductCardProps) {
  const out = stock === "out_of_stock";
  const showOld = !out && compareAt !== undefined && compareAt > price;
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  return (
    <article
      className={cx(
        "group relative flex h-full flex-col gap-2.5 rounded-card border border-line-default bg-surface-card p-3.5 shadow-card",
        "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus-ring",
        className,
      )}
      data-stock={stock}
    >
      <div className="relative aspect-101/85 overflow-hidden rounded-md bg-surface-card">
        <div className={cx("flex size-full items-center justify-center", out && "opacity-55")}>
          {isImage(image) ? (
            <img
              src={image.src}
              alt={image.alt}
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
        {(showOld && discountLabel) || badges ? (
          <div className="absolute top-0 left-0 flex flex-wrap gap-1">
            {showOld && discountLabel ? <Badge variant="discount">{discountLabel}</Badge> : null}
            {badges}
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
          {specs.slice(0, 3).map((s) => (
            <li key={s} className="truncate">
              {s}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-auto flex flex-col gap-1">
        <Price
          amount={price}
          compareAt={showOld ? compareAt : undefined}
          muted={out}
          {...(compareAtLabel ? { compareAtLabel } : {})}
        />
        <StockBadge state={stock} qty={stockQty}>
          {stockLabel}
        </StockBadge>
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
