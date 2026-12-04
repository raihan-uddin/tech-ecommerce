import { cx, formatPrice } from "@technova/ui";
import { IconCheck, IconTruck } from "@technova/ui/icons";
import { freeDeliveryProgress } from "../../lib/cart-view.ts";

/**
 * Free-delivery progress strip for the mobile cart (M07 30:15022, #911) and cart drawer
 * (F-15 252:45166, #910). Renders nothing unless the shop configured a positive
 * `storefront.delivery.free_over` threshold.
 */
export function FreeDeliveryStrip({
  subtotal,
  freeOver,
  unlockedLabel,
  remainingLabel,
  className,
}: {
  subtotal: number;
  freeOver: unknown;
  unlockedLabel: string;
  /** Template containing `{amount}`, e.g. "Add {amount} more for FREE delivery". */
  remainingLabel: string;
  className?: string;
}) {
  const progress = freeDeliveryProgress(subtotal, freeOver);
  if (!progress) return null;
  const text = progress.unlocked
    ? unlockedLabel
    : remainingLabel.replace("{amount}", formatPrice(progress.remaining));
  return (
    <div
      data-testid="free-delivery-strip"
      className={cx(
        "flex flex-col gap-2 rounded-lg border px-3.5 py-2.5 text-caption font-medium",
        progress.unlocked
          ? "border-status-success-soft bg-status-success-soft text-status-success-text"
          : "border-line-default bg-surface-card text-fg-primary",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        {progress.unlocked ? (
          <IconCheck size={16} className="shrink-0" />
        ) : (
          <IconTruck size={16} className="shrink-0 text-brand-primary-text" />
        )}
        <span>{text}</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent}
        aria-label={text}
        className="h-1.5 w-full overflow-hidden rounded-full bg-line-default"
      >
        <div
          className={cx(
            "h-full rounded-full transition-all",
            progress.unlocked ? "bg-status-success" : "bg-brand-primary",
          )}
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}
