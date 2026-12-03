import type { ReactNode } from "react";
import { cx } from "./cx.ts";

/**
 * Launch stock states (owner decision 3 Dec 2026): In stock, Low, Out of stock.
 * No "Expected" state at launch. The app maps stock counts to a state
 * (thresholds are a backend setting) and passes the translated text.
 */
export type StockState = "in_stock" | "low_stock" | "out_of_stock";

const tone: Record<StockState, string> = {
  in_stock: "text-status-success-text",
  low_stock: "text-status-warning-text",
  out_of_stock: "text-status-danger-text",
};

export interface StockBadgeProps {
  state: StockState;
  /** Translated text, e.g. "In stock" / "স্টকে আছে", "Only 2 left — order soon". Required: no English defaults. */
  children: ReactNode;
  className?: string;
}

/** Stock line with a coloured dot (S-01 235:9416). Colour is never the only signal: the text says the state. */
export function StockBadge({ state, children, className }: StockBadgeProps) {
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 text-caption", tone[state], className)}
      data-stock={state}
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-current" />
      <span>{children}</span>
    </span>
  );
}
