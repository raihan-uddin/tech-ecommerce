import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useMarginRefusal } from "../lib/margin-refusal";

/** Shows nothing: from here on a refused price list says why, also in the create form (issue 2435). */
const PriceListListMarginWidget = () => {
  useMarginRefusal();
  return null;
};

export const config = defineWidgetConfig({ zone: "price_list.list.before" });

export default PriceListListMarginWidget;
