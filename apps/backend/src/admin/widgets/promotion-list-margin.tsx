import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useMarginRefusal } from "../lib/margin-refusal";

/** Shows nothing: from here on a refused promotion says why, also in the create form (issue 352). */
const PromotionListMarginWidget = () => {
  useMarginRefusal();
  return null;
};

export const config = defineWidgetConfig({ zone: "promotion.list.before" });

export default PromotionListMarginWidget;
