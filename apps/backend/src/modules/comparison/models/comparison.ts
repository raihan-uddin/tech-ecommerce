import { model } from "@medusajs/framework/utils";

// One "X vs Y" comparison page (issue 194): two products and the staff's verdict, at
// `/compare/{a handle}-vs-{b handle}` in the order staff entered them (the reverse order
// redirects there). Ids, not handles, so a renamed product keeps its page. Shown only while
// `published`; indexable only when both products are too (the storefront decides that).
export const Comparison = model
  .define("comparison", {
    id: model.id({ prefix: "cmp" }).primaryKey(),
    product_a_id: model.text(),
    product_b_id: model.text(),
    verdict: model.json(), // {en, bn}: the short answer
    author_name: model.text(),
    author_url: model.text().nullable(),
    published: model.boolean().default(false),
  })
  .indexes([{ on: ["product_a_id", "product_b_id"], unique: true, where: "deleted_at IS NULL" }]);
