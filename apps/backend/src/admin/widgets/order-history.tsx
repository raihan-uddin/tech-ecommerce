import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { AuditHistoryWidget } from "../components/audit-history";

/** Order History widget (#732): last 20 audit entries for this order (`audit.view`). */
const OrderHistoryWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => (
  <AuditHistoryWidget entityId={order.id} />
);

export const config = defineWidgetConfig({ zone: "order.details.after" });

export default OrderHistoryWidget;
