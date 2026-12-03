import { defineLink } from "@medusajs/framework/utils";
import ProductModule from "@medusajs/medusa/product";
import AttributeModule from "../modules/attribute";

// Read-only link on product_attribute_value.product_id: product reads accept
// `fields=+attribute_values.*,+attribute_values.attribute.*` (no link table).
export default defineLink(
  { linkable: ProductModule.linkable.product, field: "id", isList: true },
  {
    ...AttributeModule.linkable.productAttributeValue.id,
    primaryKey: "product_id",
    alias: "attribute_values",
  },
  { readOnly: true },
);
