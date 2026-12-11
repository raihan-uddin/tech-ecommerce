import { model } from "@medusajs/framework/utils";

// One indexable filter landing page (technical-seo-spec §5; issues 311, 859): a category filtered
// by one brand, at `/{category path}/{brand handle}`, with its own intro. Every other filter
// combination is noindex. Ids, not handles, so a renamed category or brand keeps its pages.
export const FilterPage = model
  .define("filter_page", {
    id: model.id({ prefix: "fpage" }).primaryKey(),
    category_id: model.text(), // product_category id (read-only link)
    brand_id: model.text(), // brand id (read-only link)
    intro: model.json(), // {en, bn}: the unique text under the heading
  })
  .indexes([{ on: ["category_id", "brand_id"], unique: true, where: "deleted_at IS NULL" }]);
