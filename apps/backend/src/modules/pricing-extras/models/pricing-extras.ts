import { model } from "@medusajs/framework/utils";

// data-model.md §2.2. Amounts are whole BDT.

/**
 * Cost price. Role-protected: only `cost.view` may read it (RBAC, #285). On purpose there is
 * NO module link to product_variant, so it can never be pulled into a product read through
 * `fields=`; it is read only through this module's service by permission-checked routes.
 */
export const VariantCost = model.define("variant_cost", {
  id: model.id({ prefix: "vcost" }).primaryKey(),
  variant_id: model.text().unique(),
  cost_amount: model.number(),
  source: model.enum(["erp_import", "manual", "po_landed"]),
  updated_by: model.text().nullable(),
});

/** Display-only price data, readable on product reads through a read-only link. */
export const VariantPriceInfo = model.define("variant_price_info", {
  id: model.id({ prefix: "vpinfo" }).primaryKey(),
  variant_id: model.text().unique(),
  call_for_price: model.boolean().default(false), // hides the price and Add to cart (#301)
  card_amount: model.number().nullable(), // card/EMI price; none at launch (owner decision)
  price_updated_at: model.dateTime().nullable(),
});
