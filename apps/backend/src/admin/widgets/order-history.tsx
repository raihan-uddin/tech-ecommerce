import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { AuditHistoryWidget } from "../components/audit-history";
import { orderCardKey } from "../lib/orders";

/** Order History widget (#732): last 20 audit entries for this order (`audit.view`). */
const OrderHistoryWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => (
  <AuditHistoryWidget entityId={order.id} queryKey={orderCardKey(order.id, "history")} />
);

export const config = defineWidgetConfig({ zone: "order.details.after" });

export default OrderHistoryWidget;
