import { model } from "@medusajs/framework/utils";

// Reorder point (issue 316): "reorder this product when no more than `quantity` units can be
// sold". `location_id` null = the product's stock over all locations; a location id = the stock
// at that location alone. One row per variant and location: two partial unique indexes, because
// a plain unique index treats every null `location_id` as different. Both lead with
// `variant_id`, so the lookup by variant needs no index of its own. Staff only: it never
// reaches the Store API.
export const ReorderPoint = model
  .define("reorder_point", {
    id: model.id({ prefix: "rop" }).primaryKey(),
    variant_id: model.text(),
    location_id: model.text().nullable(),
    quantity: model.number(),
  })
  .checks([{ name: "reorder_point_quantity_check", expression: "quantity >= 0" }])
  .indexes([
    {
      on: ["variant_id", "location_id"],
      unique: true,
      where: "deleted_at IS NULL AND location_id IS NOT NULL",
    },
    { on: ["variant_id"], unique: true, where: "deleted_at IS NULL AND location_id IS NULL" },
  ]);
