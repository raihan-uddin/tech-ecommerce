import { model } from "@medusajs/framework/utils";

// One indexable filter landing page (technical-seo-spec §5; issues 311, 859): a category filtered
// by one brand (`/{category path}/{brand handle}`) or by one attribute value
// (`/{category path}/{value}`, such as /cctv-camera/4mp). Ids, not handles, so a rename keeps
// the page. `published` is the staff switch; a page is indexable only when it is published and
// the shop shows it. Search-demand columns are for staff and are not on the Store API.
export const FilterPage = model
  .define("filter_page", {
    id: model.id({ prefix: "fpage" }).primaryKey(),
    category_id: model.text(), // product_category id (read-only link)
    brand_id: model.text().nullable(), // brand id; null on an attribute-value page
    attribute_id: model.text().nullable(), // attribute id; null on a brand page
    attribute_value: model.text().nullable(), // the attribute's own value, such as "4" or "poe"
    // An attribute page's last URL segment ("4mp"), stored when the page is made so that editing
    // the attribute's key or unit does not move an indexed address. Null on a brand page (its
    // segment is the brand handle).
    slug: model.text().nullable(),
    intro: model.json(), // {en, bn}: the unique text under the heading
    seo_title: model.json().nullable(), // {en, bn}; null = the template
    h1: model.json().nullable(), // {en, bn}; null = the template heading
    seo_description: model.json().nullable(), // {en, bn}; null = the template
    published: model.boolean().default(true),
    target_query: model.text().nullable(),
    search_volume: model.number().nullable(), // monthly searches, typed by staff
    demand_notes: model.text().nullable(),
  })
  .checks([
    {
      // A brand page or an attribute-value page, never both.
      name: "filter_page_one_kind",
      expression:
        "(brand_id is not null and attribute_id is null and attribute_value is null) or (brand_id is null and attribute_id is not null and attribute_value is not null)",
    },
  ])
  .indexes([
    {
      on: ["category_id", "brand_id"],
      unique: true,
      where: "deleted_at IS NULL AND brand_id IS NOT NULL",
    },
    {
      name: "IDX_filter_page_category_attribute_value_unique", // as the migration named it
      on: ["category_id", "attribute_id", "attribute_value"],
      unique: true,
      where: "deleted_at IS NULL AND attribute_id IS NOT NULL",
    },
    {
      on: ["category_id", "slug"],
      unique: true,
      where: "deleted_at IS NULL AND slug IS NOT NULL",
    },
  ]);
