import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { formatPrice } from "./format.ts";

// One money formatter for storefront and admin (issue 55): "৳1,18,500",
// Latin digits on both locales, BD lakh grouping, no decimals.

export type PriceSize = "sm" | "md" | "lg";

const sizes: Record<PriceSize, string> = {
  sm: "text-body font-semibold",
  md: "text-h4", // product card: Figma 20 px bold
  lg: "text-h4", // product page price block
};

export interface PriceProps {
  amount: number;
  /** Former price, shown struck through only when higher than `amount`. */
  compareAt?: number | undefined;
  size?: PriceSize;
  /** Muted colour, e.g. out of stock. */
  muted?: boolean;
  /** Screen-reader prefix for the struck-through price ("Previous price" / "আগের দাম"). */
  compareAtLabel?: string;
  className?: string;
}

/** A price with an optional struck-through former price (Figma card 2:244, PDP 198:3333). */
export function Price({
  amount,
  compareAt,
  size = "md",
  muted = false,
  compareAtLabel = "Previous price",
  className,
}: PriceProps) {
  const showOld = compareAt !== undefined && compareAt > amount;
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
        <s className="text-caption text-fg-muted tabular-nums">
          <span className="sr-only">{compareAtLabel}: </span>
          {formatPrice(compareAt)}
        </s>
      ) : null}
    </span>
  );
}

export interface PriceBlockProps {
  /** Cash / online price: what the shopper pays at launch (COD, showroom). */
  cash: number;
  /** Former cash price (struck through). */
  compareAt?: number | undefined;
  /** Card / regular price: display-only until online payments launch (owner decision). */
  card?: number | undefined;
  cashLabel?: ReactNode;
  cardLabel?: ReactNode;
  compareAtLabel?: string;
  muted?: boolean;
  className?: string;
}

/** Product page price block: cash price and card (regular) price side by side (198:3333). */
export function PriceBlock({
  cash,
  compareAt,
  card,
  cashLabel = "Cash / Online Price",
  cardLabel = "Regular Price",
  compareAtLabel,
  muted,
  className,
}: PriceBlockProps) {
  return (
    <dl className={cx("flex flex-wrap gap-x-8 gap-y-3", className)}>
      <div className="flex flex-col gap-1">
        <dt className="text-caption font-semibold text-fg-secondary">{cashLabel}</dt>
        <dd>
          <Price
            amount={cash}
            compareAt={compareAt}
            size="lg"
            muted={muted ?? false}
            {...(compareAtLabel ? { compareAtLabel } : {})}
          />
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
