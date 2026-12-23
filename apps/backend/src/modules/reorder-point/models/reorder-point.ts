import { model } from "@medusajs/framework/utils";

// Reorder point (issue 316): "reorder this product when no more than `quantity` units can be
// sold". `location_id` null = the product's stock over all locations; a location id = the stock
// at that location alone. One row per variant and location: the unique index on
// (variant_id, location_id) covers the rows with a location and serves every lookup by variant
// (nulls are distinct in it, so it does not limit the all-locations rows); the partial unique
// index on variant_id allows one all-locations row per variant. Rows of a deleted variant,
// product or stock location are soft-deleted by the subscriber `reorder-point-cleanup`.
// Staff only: it never reaches the Store API.
export const ReorderPoint = model
  .define("reorder_point", {
    id: model.id({ prefix: "rop" }).primaryKey(),
    variant_id: model.text(),
    location_id: model.text().nullable(),
    quantity: model.number(),
  })
  .checks([{ name: "reorder_point_quantity_check", expression: "quantity >= 0" }])
  .indexes([
    { on: ["variant_id", "location_id"], unique: true, where: "deleted_at IS NULL" },
    { on: ["variant_id"], unique: true, where: "deleted_at IS NULL AND location_id IS NULL" },
  ]);
