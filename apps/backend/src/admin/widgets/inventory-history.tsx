import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminInventoryItem, DetailWidgetProps } from "@medusajs/framework/types";
import { AuditHistoryWidget } from "../components/audit-history";

/** Inventory History widget (#732): last 20 audit entries for this item and its stock levels (`audit.view`). */
const InventoryHistoryWidget = ({ data: item }: DetailWidgetProps<AdminInventoryItem>) => (
  <AuditHistoryWidget entityId={item.id} matchPrefix />
);

export const config = defineWidgetConfig({ zone: "inventory_item.details.after" });

export default InventoryHistoryWidget;
