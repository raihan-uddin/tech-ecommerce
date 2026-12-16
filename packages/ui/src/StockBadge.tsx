import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { IconCheck } from "./icons/generated.tsx";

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

const soft: Record<StockState, string> = {
  in_stock: "bg-status-success-soft",
  low_stock: "bg-status-warning-soft",
  out_of_stock: "bg-status-danger-soft",
};

export interface StockBadgeProps {
  state: StockState;
  /**
   * "line" (default): dot + text, as on cards.
   * "chip": the filled product-page chip (198:3367), with a check when in stock.
   * "pill": the price-list status (T-09 198:9121): round, text only. The word is the state.
   */
  variant?: "line" | "chip" | "pill";
  /** Translated text, e.g. "In stock" / "স্টকে আছে", "Only 2 left — order soon". Required: no English defaults. */
  children: ReactNode;
  /** Grey instead of the state's colour: a discontinued model ("● Discontinued", S-01 235:9416). */
  muted?: boolean;
  className?: string;
}

/** Stock line with a coloured dot (S-01 235:9416). Colour is never the only signal: the text says the state. */
export function StockBadge({
  state,
  variant = "line",
  children,
  muted = false,
  className,
}: StockBadgeProps) {
  const chip = variant === "chip";
  const pill = variant === "pill";
  return (
    <span
      className={cx(
        "inline-flex items-center text-caption",
        chip && "gap-1 rounded-badge px-2 py-0.75 font-semibold",
        pill && "rounded-full px-3 py-1.5 font-semibold",
        !chip && !pill && "gap-1.5",
        (chip || pill) && soft[state],
        muted ? "text-fg-secondary" : tone[state],
        className,
      )}
      data-stock={state}
    >
      {pill ? null : chip && state === "in_stock" ? (
        <IconCheck size={12} className="shrink-0" />
      ) : (
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-current" />
      )}
      <span>{children}</span>
    </span>
  );
}
