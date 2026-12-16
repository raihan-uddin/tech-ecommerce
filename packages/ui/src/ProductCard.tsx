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
  /** Full product name; up to 3 lines (one on phones), so the model number stays visible. */
  title: string;
  /** An image file, or a ReactNode (e.g. next/image with alt="") that fills the 101:85 frame. */
  image: ProductCardImage | ReactNode;
  /** Up to 3 key specs, one line each (not shown on phones). */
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
  /** Grey stock line: a discontinued model (S-01 235:9416, "● Discontinued · see newer model"). */
  stockMuted?: boolean;
  /** Discount badge text, e.g. "-12%" / "১২% ছাড়"; shown only with a higher compareAt and in stock. */
  discountLabel?: string;
  /** Extra badges (New, Accent…) on the image; hidden when out of stock. */
  badges?: ReactNode;
  /** EMI line; pass it only when the EMI add-on flag is on. */
  emi?: ReactNode;
  /**
   * A control under the stock line that stays clickable over the card's link, e.g. the wishlist's
   * price-drop switch (client component).
   */
  note?: ReactNode;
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
  /**
   * `row` = the listing's list view from lg up (Figma T-04 198:4970): photo 150x120 on the left,
   * title and specs in the middle, price and action in a 170 px column on the right. Below lg it
   * is the card, except on phones (M03's toggle 198:10833): a 96 px photo beside the title,
   * price and action.
   */
  layout?: "card" | "row" | "row-desktop";
  className?: string;
};

function isImage(x: unknown): x is ProductCardImage {
  return typeof x === "object" && x !== null && "src" in x && !("props" in x);
}

/**
 * Product card (Figma 2:244 as used on 283:1159, e.g. 198:231, and the stock states S-01
 * 235:9416): image → title → specs → price → stock → actions. 232 px wide in
 * the 5-column desktop grid; fills its grid cell. Below md it is the phone card (TM-01
 * 198:10599): image, one-line title, price and the action. Server component.
 *
 * From md up the price, stock line and action sit at the same height in every card of a grid
 * row, as in the frames (where every card has all three): the block is pinned to the bottom, and
 * a card without a stock line or without an action keeps their place empty.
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
  stockMuted = false,
  discountLabel,
  badges,
  emi,
  note,
  action,
  secondaryActions,
  hoverAction,
  headingLevel = 3,
  layout = "card",
  className,
}: ProductCardProps) {
  // "row-desktop" (search results): the row from lg up, the card on phones.
  const rowClasses = (classes: string) =>
    layout === "row-desktop"
      ? classes
          .split(" ")
          .filter((c) => !c.startsWith("max-lg:") && !c.startsWith("md:max-lg:"))
          .join(" ")
      : classes;
  const row = layout !== "card";
  const out = stock === "out_of_stock";
  const discounted = !out && price !== null && compareAt !== undefined && compareAt > price;
  const showBadges = !out && ((discounted && discountLabel) || badges);
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  return (
    <article
      className={cx(
        "group relative flex h-full flex-col gap-1.5 rounded-card-phone border border-line-default bg-surface-card p-2.5 md:gap-2.5 md:rounded-card md:p-3.5 md:shadow-card",
        // ring only when the card's link has keyboard focus, not its buttons
        "has-[a[data-card-link]:focus-visible]:outline-2 has-[a[data-card-link]:focus-visible]:outline-offset-2 has-[a[data-card-link]:focus-visible]:outline-focus-ring",
        row &&
          rowClasses(
            "max-lg:grid max-lg:grid-cols-[--spacing(24)_minmax(0,1fr)] max-lg:content-center max-lg:gap-x-3 md:max-lg:grid-cols-[--spacing(30)_minmax(0,1fr)] lg:grid lg:grid-cols-[--spacing(35)_minmax(0,1fr)_--spacing(56)] lg:grid-rows-[auto_auto_1fr] lg:gap-x-5 lg:gap-y-1.5 lg:p-4",
          ),
        className,
      )}
      data-stock={stock}
    >
      <div
        className={cx(
          "relative aspect-square overflow-hidden rounded-lg bg-surface-card md:rounded-md",
          row && rowClasses("max-lg:row-span-3 max-lg:self-center lg:row-span-3 lg:self-center"),
        )}
      >
        {/* Out of stock mutes the photo only: the "no photo" caption must keep its contrast. */}
        <div
          className={cx(
            "flex size-full items-center justify-center p-2",
            out && "[&_img]:opacity-55",
          )}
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
        {hoverAction && !row ? (
          // Mouse desktops only (never over the photo on touch): appears on card hover or when it
          // takes keyboard focus; invisible until then.
          <div className="absolute inset-x-0 bottom-2 z-10 hidden justify-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 lg:[@media(hover:hover)]:flex">
            {hoverAction}
          </div>
        ) : null}
      </div>

      <H
        className={cx(
          "text-body-sm font-semibold text-fg-primary max-md:leading-4 md:line-clamp-3 md:text-body md:font-medium",
          row &&
            rowClasses("max-lg:col-start-2 lg:col-start-2 lg:line-clamp-2 lg:self-end lg:text-h3"),
        )}
      >
        <a
          href={href}
          data-card-link
          // One line on phones: the link itself is the clipped box, so its hit area stays in the card.
          className="outline-none after:absolute after:inset-0 after:rounded-card-phone hover:text-brand-primary-text max-md:block max-md:truncate md:after:rounded-card"
        >
          {title}
        </a>
      </H>

      {specs.length ? (
        <ul
          className={cx(
            "flex flex-col text-caption leading-4.25 text-fg-secondary max-md:hidden",
            row &&
              rowClasses(
                "lg:col-start-2 lg:row-start-2 lg:grid lg:grid-cols-2 lg:gap-x-6 lg:gap-y-0.5 lg:self-start lg:text-body",
              ),
          )}
        >
          {specs.slice(0, 3).map((s, i) => (
            <li key={i} className={cx("truncate", !row && "before:content-['•_']")}>
              {s}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Price, stock and the buttons: one stack. In the list view from lg up it is the right
          column, top-aligned and right-aligned in every row; elsewhere the wrapper adds no box. */}
      <div
        className={cx(
          "contents",
          row &&
            rowClasses(
              "lg:col-start-3 lg:row-span-3 lg:row-start-1 lg:flex lg:flex-col lg:items-end lg:gap-3 lg:self-start",
            ),
        )}
      >
        <div
          className={cx(
            "mt-auto flex flex-col gap-1 md:gap-2.5",
            row &&
              rowClasses(
                "max-lg:col-start-2 max-lg:mt-0 lg:mt-0 lg:w-full lg:items-end lg:gap-2 lg:text-right",
              ),
          )}
        >
          {/* One line, as high as a price: the unit follows the price, as the former price does. */}
          <div
            className={cx(
              "flex flex-wrap items-baseline gap-x-2",
              row && rowClasses("lg:justify-end"),
            )}
          >
            {price === null ? (
              <span className="text-body font-semibold text-fg-primary md:leading-6.5">
                {priceOnRequestLabel}
              </span>
            ) : discounted ? (
              <Price
                amount={price}
                compareAt={compareAt!}
                compareAtLabel={compareAtLabel ?? ""}
                {...(row ? { size: "row" as const } : {})}
              />
            ) : (
              <Price amount={price} muted={out} {...(row ? { size: "row" as const } : {})} />
            )}
            {price !== null && priceUnit ? (
              <span className="text-caption text-fg-secondary">{priceUnit}</span>
            ) : null}
          </div>
          {stock ? (
            // Phones: only when there is something to say (the in-stock card has no stock line).
            <StockBadge
              state={stock}
              muted={stockMuted}
              className={stock === "in_stock" ? "max-md:hidden" : undefined}
            >
              {stockLabel}
            </StockBadge>
          ) : (
            // Unknown stock: the line's place is kept (card layout, md up).
            <span aria-hidden className={cx("text-caption max-md:hidden", row && "lg:hidden")}>
              &nbsp;
            </span>
          )}
          {emi ? <p className="text-caption text-fg-muted">{emi}</p> : null}
          {note ? <div className="relative z-10">{note}</div> : null}
        </div>

        {hoverAction && row ? (
          // List rows: no pill over the small photo. Mouse desktops get a small text button under
          // the price and stock instead (touch and tablets open the card).
          <div
            className={rowClasses(
              "relative z-10 hidden lg:[@media(hover:hover)]:flex lg:w-full lg:justify-end [&_button]:min-h-8 [&_button]:border-transparent [&_button]:bg-transparent! [&_button]:px-2 [&_button]:text-body-sm [&_button]:text-brand-primary-text [&_button]:shadow-none",
            )}
          >
            {hoverAction}
          </div>
        ) : null}

        {action || secondaryActions ? (
          <div
            className={cx(
              "relative z-10 flex items-start gap-2",
              // The button never shrinks below its text; the icon buttons wrap under it instead.
              row &&
                rowClasses(
                  "max-lg:col-start-2 flex-wrap [&>a]:min-w-fit [&>form]:min-w-fit max-lg:[&>form]:min-w-0 lg:w-full lg:justify-end",
                ),
            )}
          >
            {action}
            {secondaryActions}
          </div>
        ) : (
          // No action (e.g. call for price with no hotline): the button's place is kept (card layout, md
          // up): one line of the md Button's text and padding, so it is as high in every language.
          <div
            aria-hidden
            className={cx("min-h-10 py-2.5 text-body max-md:hidden", row && "lg:hidden")}
          >
            &nbsp;
          </div>
        )}
      </div>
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
      <div className={cx(bar, "aspect-square w-full")} />
      <div className={cx(bar, "h-3 w-full")} />
      <div className={cx(bar, "h-3 w-3/4")} />
      <div className={cx(bar, "h-2.5 w-1/2")} />
      <div className={cx(bar, "h-4.5 w-2/5")} />
      <div className={cx(bar, "h-9 w-full")} />
    </div>
  );
}
