import { Badge, type BadgeVariant } from "@technova/ui";
import type { OrderStatus } from "../../lib/orders.ts";

const VARIANT: Record<OrderStatus, BadgeVariant> = {
  processing: "accent",
  ready_for_pickup: "accent",
  shipped: "info",
  delivered: "new",
  cancelled: "discount",
};

/** Order status chip (F-26): the colour never carries the meaning alone, the label does. */
export function OrderStatusBadge({ status, label }: { status: OrderStatus; label: string }) {
  return (
    <Badge variant={VARIANT[status]} data-testid="order-status">
      {label}
    </Badge>
  );
}
