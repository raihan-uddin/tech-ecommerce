import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPriceList, DetailWidgetProps } from "@medusajs/framework/types";
import { MarginCheckCard } from "../components/margin-check";
import { usePermissions } from "../lib/permissions";

/** A price list, also a flash deal, below cost plus the minimum margin: a warning (issue 352). */
const PriceListMarginWidget = ({ data: list }: DetailWidgetProps<AdminPriceList>) => {
  const { can } = usePermissions();
  if (!can("prices.view") || !can("cost.view")) return null;
  return <MarginCheckCard path={`/admin/price-lists/${list.id}/margin-check`} version={list} />;
};

export const config = defineWidgetConfig({ zone: "price_list.details.after" });

export default PriceListMarginWidget;
