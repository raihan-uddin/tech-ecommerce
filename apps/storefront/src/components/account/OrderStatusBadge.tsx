import { cx } from "@technova/ui";
import type { OrderStatus } from "../../lib/orders.ts";

// Solid chips, 22 px, caption semibold (F-26). Shipped is brand, delivered green, cancelled red.
// Processing stays dark text on the warning fill: white on that amber fails contrast.
const SOLID: Record<OrderStatus, string> = {
  processing: "bg-status-warning text-status-on-warning",
  ready_for_pickup: "bg-status-warning text-status-on-warning",
  shipped: "bg-brand-primary text-brand-on-primary",
  delivered: "bg-status-success text-status-on-success",
  cancelled: "bg-status-danger text-status-on-danger",
};

/** Order status chip (F-26): the colour never carries the meaning alone, the label does. */
export function OrderStatusBadge({ status, label }: { status: OrderStatus; label: string }) {
  return (
    <span
      data-testid="order-status"
      className={cx(
        "inline-flex h-5.5 large-text:h-auto shrink-0 items-center rounded-badge px-2 text-caption font-semibold",
        SOLID[status],
      )}
    >
      {label}
    </span>
  );
}
