import { MedusaError, MedusaService } from "@medusajs/framework/utils";
import { Attribute, CategoryAttribute, ProductAttributeValue } from "./models/attribute";
import { toTypedValue, type AttributeDef } from "./typed-value";

class AttributeModuleService extends MedusaService({
  Attribute,
  CategoryAttribute,
  ProductAttributeValue,
}) {
  /**
   * Replaces a product's attribute values with `values` (keyed by attribute key), validating
   * each against its attribute type. Unknown keys and invalid values throw before any write.
   */
  async setProductAttributeValues(productId: string, values: Record<string, unknown>) {
    const keys = Object.keys(values);
    const attributes = keys.length ? await this.listAttributes({ key: keys }) : [];
    const unknown = keys.filter((k) => !attributes.some((a) => a.key === k));
    if (unknown.length) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Unknown attribute: ${unknown.join(", ")}`,
      );
    }
    const rows = attributes.map((a) => ({
      product_id: productId,
      attribute_id: a.id,
      ...toTypedValue(a as AttributeDef, values[a.key]),
    }));

    const existing = await this.listProductAttributeValues({ product_id: productId });
    const byAttr = new Map(existing.map((v) => [v.attribute_id, v.id]));
    const toDelete = existing.filter((v) => !rows.some((r) => r.attribute_id === v.attribute_id));
    if (toDelete.length) await this.deleteProductAttributeValues(toDelete.map((v) => v.id));

    const toUpdate = rows.filter((r) => byAttr.has(r.attribute_id));
    const toCreate = rows.filter((r) => !byAttr.has(r.attribute_id));
    if (toUpdate.length) {
      await this.updateProductAttributeValues(
        toUpdate.map((r) => ({ id: byAttr.get(r.attribute_id)!, ...r })),
      );
    }
    if (toCreate.length) await this.createProductAttributeValues(toCreate);
    return this.listProductAttributeValues({ product_id: productId }, { relations: ["attribute"] });
  }
}

export default AttributeModuleService;
