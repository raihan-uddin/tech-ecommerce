import type { ReactNode } from "react";
import { cx } from "./cx.ts";

/**
 * Launch stock states (owner decision 3 Dec 2026): In stock, Low, Out of stock.
 * No "Expected" state at launch. The app maps stock counts to a state
 * (thresholds are a backend setting) and passes translated text.
 */
export type StockState = "in_stock" | "low_stock" | "out_of_stock";

const tone: Record<StockState, string> = {
  in_stock: "text-status-success-text",
  low_stock: "text-status-warning-text",
  out_of_stock: "text-status-danger-text",
};

const defaults: Record<StockState, (qty?: number) => string> = {
  in_stock: () => "In stock",
  low_stock: (qty) => (qty ? `Only ${qty} left — order soon` : "Low stock"),
  out_of_stock: () => "Out of stock",
};

export interface StockBadgeProps {
  state: StockState;
  /** Units left, used by the default low-stock text. */
  qty?: number | undefined;
  /** Translated text; replaces the English default (e.g. "স্টকে আছে"). */
  children?: ReactNode;
  className?: string;
}

/** Stock line with a coloured dot (S-01 235:9416). Colour is never the only signal: the text says the state. */
export function StockBadge({ state, qty, children, className }: StockBadgeProps) {
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 text-caption", tone[state], className)}
      data-stock={state}
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-current" />
      <span>{children ?? defaults[state](qty)}</span>
    </span>
  );
}
