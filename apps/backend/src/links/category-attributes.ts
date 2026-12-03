import { defineLink } from "@medusajs/framework/utils";
import ProductModule from "@medusajs/medusa/product";
import AttributeModule from "../modules/attribute";

// Read-only link on category_attribute.category_id: the facets configured for a category.
export default defineLink(
  { linkable: ProductModule.linkable.productCategory, field: "id", isList: true },
  {
    ...AttributeModule.linkable.categoryAttribute.id,
    primaryKey: "category_id",
    alias: "category_attributes",
  },
  { readOnly: true },
);
