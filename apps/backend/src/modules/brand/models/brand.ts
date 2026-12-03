import { model } from "@medusajs/framework/utils";

// data-model.md §2.1. Many products link to one brand (src/links/product-brand.ts).
export const Brand = model.define("brand", {
  id: model.id({ prefix: "brand" }).primaryKey(),
  name: model.text().unique(),
  handle: model.text().unique(), // URL slug for /brand/{handle}
  logo_url: model.text().nullable(),
  description: model.json().nullable(), // {en, bn}
  website: model.text().nullable(),
  is_active: model.boolean().default(true),
  rank: model.number().default(0),
});
