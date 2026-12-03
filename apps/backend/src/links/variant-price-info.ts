import { defineLink } from "@medusajs/framework/utils";
import ProductModule from "@medusajs/medusa/product";
import PricingExtrasModule from "../modules/pricing-extras";

// Read-only link on variant_price_info.variant_id: `fields=+variants.price_info.*`.
// variant_cost deliberately has no link (cost never travels with product reads).
export default defineLink(
  { linkable: ProductModule.linkable.productVariant, field: "id" },
  {
    ...PricingExtrasModule.linkable.variantPriceInfo.id,
    primaryKey: "variant_id",
    alias: "price_info",
  },
  { readOnly: true },
);
