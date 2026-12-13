import { model } from "@medusajs/framework/utils";

// data-model.md §2.1. Many products link to one brand (src/links/product-brand.ts).
export const Brand = model.define("brand", {
  id: model.id({ prefix: "brand" }).primaryKey(),
  name: model.text().unique(),
  handle: model.text().unique(), // URL slug for /brand/{handle}
  logo_url: model.text().nullable(),
  description: model.json().nullable(), // {en, bn}
  // The brand page's own text (issue 164): bottom_heading, bottom_text, faqs and the SEO
  // overrides, checked with `brand_content` in @technova/clients/content.
  content: model.json().nullable(),
  website: model.text().nullable(),
  is_active: model.boolean().default(true),
  rank: model.number().default(0),
});
