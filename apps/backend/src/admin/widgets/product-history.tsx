import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { AuditHistoryWidget } from "../components/audit-history";

/** Product History widget (#732): last 20 audit entries for this product (`audit.view`). */
const ProductHistoryWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => (
  <AuditHistoryWidget entityId={product.id} />
);

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductHistoryWidget;
