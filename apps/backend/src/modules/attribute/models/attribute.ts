import { model } from "@medusajs/framework/utils";
import { FACET_DISPLAYS } from "../../../lib/category-facets";

// data-model.md §2.3: typed spec attributes shared by filters, search and the Package Builder.

export const ATTRIBUTE_TYPES = ["enum", "enum_multi", "number", "boolean", "text"] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

export const Attribute = model.define("attribute", {
  id: model.id({ prefix: "attr" }).primaryKey(),
  key: model.text().unique(), // e.g. resolution_mp, channels, poe_budget_w
  label: model.json(), // {en, bn}
  // enum_multi: several allowed values on one product (e.g. power "PoE" + "12V").
  type: model.enum([...ATTRIBUTE_TYPES]),
  unit: model.text().nullable(), // MP, W, TB, ch
  // number attributes: which way is better on "X vs Y" pages ("higher" | "lower"; issue 194).
  // null = no winner is shown for this spec.
  better: model.text().nullable(),
  options: model.json().nullable(), // enum / enum_multi: [{value, label: {en, bn}}]
  // Product page spec table group (issue 1500): {key, label: {en, bn?}, rank}; null = ungrouped.
  // Attributes with the same group key share one label and rank (the admin keeps them in step).
  spec_group: model.json().nullable(),
  is_filter: model.boolean().default(false),
  is_builder_attr: model.boolean().default(false),
  category_attributes: model.hasMany(() => CategoryAttribute, { mappedBy: "attribute" }),
  values: model.hasMany(() => ProductAttributeValue, { mappedBy: "attribute" }),
});

export const CategoryAttribute = model
  .define("category_attribute", {
    id: model.id({ prefix: "catattr" }).primaryKey(),
    category_id: model.text(), // product_category id (read-only link)
    attribute: model.belongsTo(() => Attribute, { mappedBy: "category_attributes" }),
    rank: model.number().default(0), // facet order
    is_facet: model.boolean().default(true),
    display: model.enum([...FACET_DISPLAYS]).default("checkbox"),
  })
  .indexes([{ on: ["category_id", "attribute_id"], unique: true }]);

export const ProductAttributeValue = model
  .define("product_attribute_value", {
    id: model.id({ prefix: "pattr" }).primaryKey(),
    product_id: model.text(), // product id (read-only link)
    attribute: model.belongsTo(() => Attribute, { mappedBy: "values" }),
    value_text: model.text().nullable(), // enum value or free text
    value_list: model.array().nullable(), // enum_multi values
    value_number: model.bigNumber().nullable(), // numeric (exact: 2.8 mm stays 2.8)
    value_bool: model.boolean().nullable(),
  })
  .indexes([{ on: ["product_id", "attribute_id"], unique: true }]);
