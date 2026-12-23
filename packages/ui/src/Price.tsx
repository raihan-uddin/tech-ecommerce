import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { formatPrice } from "./format.ts";

// One money formatter for storefront and admin (issue 55): "৳1,18,500",
// Latin digits on both locales, BD lakh grouping, no decimals.
// No English defaults: every label is passed by the app (EN or বাংলা).

export type PriceSize = "sm" | "md" | "lg" | "row";

const sizes: Record<PriceSize, string> = {
  sm: "text-body font-semibold",
  // Product card: 20/26 bold (2:253); on phones 15/24 (198:10603).
  md: "text-price-sm md:text-h4 md:leading-6.5",
  lg: "text-h4", // product page price block
  // List row (T-04 198:4981, F-30 252:52406): 24/32 bold from lg up; the card's sizes below.
  // md:leading-6.5 sets --tw-leading, which outranks text-h2's own line height, so lg resets it.
  row: "text-price-sm md:text-h4 md:leading-6.5 lg:text-h2 lg:leading-(--text-h2--line-height)",
};

/** A former price always comes with its screen-reader label ("Previous price" / "আগের দাম"). */
export type CompareAtProps =
  | { compareAt?: undefined; compareAtLabel?: string }
  | { compareAt: number; compareAtLabel: string };

export type PriceProps = CompareAtProps & {
  amount: number;
  size?: PriceSize;
  /** Muted colour, and never a former price (out of stock: no discount signals). */
  muted?: boolean;
  className?: string;
};

/** A price with an optional struck-through former price (Figma card 2:244, PDP 198:3333). */
export function Price({
  amount,
  compareAt,
  compareAtLabel,
  size = "md",
  muted = false,
  className,
}: PriceProps) {
  const showOld = !muted && compareAt !== undefined && compareAt > amount;
  return (
    <span className={cx("inline-flex flex-wrap items-baseline gap-x-2", className)}>
      <span
        className={cx(
          sizes[size],
          "tabular-nums",
          muted ? "text-fg-muted" : "text-brand-accent-text",
        )}
      >
        {formatPrice(amount)}
      </span>
      {showOld ? (
        <s
          className={cx(
            "text-fg-muted tabular-nums",
            size === "md" ? "text-micro font-normal md:text-caption" : "text-caption",
          )}
        >
          <span className="sr-only">{compareAtLabel}: </span>
          {formatPrice(compareAt)}
        </s>
      ) : null}
    </span>
  );
}

export type PriceBlockProps = CompareAtProps & {
  /** Cash / online price: what the shopper pays at launch (COD, showroom). */
  cash: number;
  /** Card / regular price: display-only until online payments launch (owner decision). */
  card?: number | undefined;
  cashLabel: ReactNode;
  cardLabel: ReactNode;
  /** Out of stock: muted, and the former price is hidden. */
  muted?: boolean;
  className?: string;
};

/** Product page price block: cash price and card (regular) price side by side (198:3333). */
export function PriceBlock({
  cash,
  card,
  cashLabel,
  cardLabel,
  muted = false,
  className,
  ...compare
}: PriceBlockProps) {
  return (
    <dl className={cx("flex flex-wrap gap-x-8 gap-y-3", className)}>
      <div className="flex flex-col gap-1">
        <dt className="text-caption font-semibold text-fg-secondary">{cashLabel}</dt>
        <dd>
          <Price amount={cash} size="lg" muted={muted} {...compare} />
        </dd>
      </div>
      {card !== undefined && card > 0 ? (
        <div className="flex flex-col gap-1">
          <dt className="text-caption font-semibold text-fg-secondary">{cardLabel}</dt>
          <dd className={cx("text-h4 tabular-nums", muted ? "text-fg-muted" : "text-fg-primary")}>
            {formatPrice(card)}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

export type PriceBoxesProps = PriceBlockProps & {
  /** Caption under the card price ("Card price"). */
  cardNote?: ReactNode;
  /** One more box after the prices (the bulk "Get a quote" box); style it with `priceBoxClass`. */
  children?: ReactNode;
};

// Shape shared by the product-page price boxes (198:3405): 98 high, radius 10, padding 14.
// Stacked on phones, where each box is as tall as its text.
const boxShape = "flex flex-col gap-1 rounded-lg border p-3.5 text-left md:min-h-24.5";

/** A neutral price box (regular price, bulk quote): page tint with the default border. */
export const priceBoxClass = `${boxShape} border-line-default bg-surface-page`;

/**
 * Product page price boxes (T-03 198:3405): cash / online price on the accent tint, then the
 * regular (card) price when the product has one, then the caller's extra box.
 */
export function PriceBoxes({
  cash,
  card,
  cashLabel,
  cardLabel,
  cardNote,
  muted = false,
  className,
  children,
  compareAt,
  compareAtLabel,
}: PriceBoxesProps) {
  const label = "text-caption font-semibold text-fg-secondary";
  const showOld = !muted && compareAt !== undefined && compareAt > cash;
  return (
    <div className={cx("grid grid-cols-1 gap-2.5 md:grid-cols-3", className)}>
      <dl className="contents">
        <div className={cx(boxShape, "border-brand-accent bg-brand-accent-soft")}>
          <dt className={label}>{cashLabel}</dt>
          <dd
            className={cx(
              "text-h4 tabular-nums",
              muted ? "text-fg-muted" : "text-brand-accent-text",
            )}
          >
            {formatPrice(cash)}
          </dd>
          {showOld ? (
            <dd className="text-caption text-fg-muted tabular-nums">
              <s>
                <span className="sr-only">{compareAtLabel}: </span>
                {formatPrice(compareAt)}
              </s>
            </dd>
          ) : null}
        </div>
        {card !== undefined && card > 0 ? (
          <div className={priceBoxClass}>
            <dt className={label}>{cardLabel}</dt>
            <dd className={cx("text-h4 tabular-nums", muted ? "text-fg-muted" : "text-fg-primary")}>
              {formatPrice(card)}
            </dd>
            {cardNote ? <dd className="text-caption text-fg-muted">{cardNote}</dd> : null}
          </div>
        ) : null}
      </dl>
      {children}
    </div>
  );
}
