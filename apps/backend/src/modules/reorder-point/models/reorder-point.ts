import { model } from "@medusajs/framework/utils";

// Reorder point (issue 316): "reorder this product when no more than `quantity` units can be
// sold". `location_id` null = the product's stock over all locations; a location id = the stock
// at that location alone. One row per variant and location (the migration holds the unique
// index and the quantity check). Staff only: it never reaches the Store API.
export const ReorderPoint = model.define("reorder_point", {
  id: model.id({ prefix: "rop" }).primaryKey(),
  variant_id: model.text().index(),
  location_id: model.text().nullable(),
  quantity: model.number(),
});
