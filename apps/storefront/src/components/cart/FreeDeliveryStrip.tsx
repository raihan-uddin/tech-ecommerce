import { formatPrice } from "@technova/ui";
import { freeDeliveryProgress } from "../../lib/cart-view.ts";

export interface FreeDeliveryStripLabels {
  /** Message below the threshold, receiving the formatted taka amount (e.g. "৳1,800"). */
  remaining: (amount: string) => string;
  /** Message once the cart reaches or passes the threshold. */
  unlocked: string;
  /** Accessible name for the progress bar. */
  progressLabel: string;
}

/**
 * Free-delivery progress strip (Figma F-15 252:45166 in the drawer; M07 on phone /cart; issue 1028).
 * Renders nothing when the shop has no free-delivery threshold (`freeOver` null or non-positive).
 * Uses `freeDeliveryProgress` / `isFreeDelivery` so the strip, cart page and checkout always agree.
 */
export function FreeDeliveryStrip({
  subtotal,
  freeOver,
  labels,
  variant = "drawer",
  className,
}: {
  subtotal: number;
  freeOver: number | null | undefined;
  labels: FreeDeliveryStripLabels;
  /** `drawer`: full-width 62 px strip below the drawer header. `card`: rounded banner on phone /cart. */
  variant?: "drawer" | "card";
  className?: string;
}) {
  const progress = freeDeliveryProgress(subtotal, freeOver);
  if (!progress) return null;
  const message = progress.unlocked
    ? labels.unlocked
    : labels.remaining(formatPrice(progress.remaining));
  const layout = variant === "drawer" ? "shrink-0 px-6 py-3.5" : "rounded-lg px-3.5 py-2.5";
  const tone = progress.unlocked
    ? "bg-status-success-soft text-status-success-text"
    : "bg-brand-primary-soft text-brand-primary-text";
  return (
    <div
      data-testid="free-delivery-strip"
      data-state={progress.unlocked ? "unlocked" : "progress"}
      className={["flex flex-col gap-2", layout, tone, className].filter(Boolean).join(" ")}
    >
      <p className="flex items-center gap-1.5 text-body font-semibold tabular-nums">
        {/* Figma 252:45166 (Unlocked): a party popper before the text; the progress state has none. */}
        {progress.unlocked ? <span aria-hidden="true">🎉</span> : null}
        <span>{message}</span>
      </p>
      <div
        role="progressbar"
        aria-label={labels.progressLabel}
        aria-valuemin={0}
        aria-valuemax={progress.threshold}
        aria-valuenow={Math.min(Math.max(0, subtotal), progress.threshold)}
        aria-valuetext={message}
        className={
          progress.unlocked
            ? "h-1.5 w-full overflow-hidden rounded-full bg-status-success/20"
            : "h-1.5 w-full overflow-hidden rounded-full bg-brand-primary/20"
        }
      >
        <div
          className={
            progress.unlocked
              ? "h-full rounded-full bg-status-success transition-all"
              : "h-full rounded-full bg-brand-primary transition-all"
          }
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}
