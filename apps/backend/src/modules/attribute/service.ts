import type { Context } from "@medusajs/framework/types";
import {
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
  MedusaService,
} from "@medusajs/framework/utils";
import { Attribute, CategoryAttribute, ProductAttributeValue } from "./models/attribute";
import { toTypedValue, type AttributeDef } from "./typed-value";

class AttributeModuleService extends MedusaService({
  Attribute,
  CategoryAttribute,
  ProductAttributeValue,
}) {
  /**
   * Replaces a product's attribute values with `values` (keyed by attribute key), validating
   * each against its attribute type. Unknown keys and invalid values throw before any write;
   * the delete/update/create run in one transaction, so a failure leaves the old values.
   * One write at a time per product: `check` gets the values this write replaces (with their
   * attribute); it may refuse the write by throwing, or leave them as they are with `false`.
   */
  @InjectTransactionManager()
  async setProductAttributeValues(
    productId: string,
    values: Record<string, unknown>,
    check?: (existing: unknown[]) => boolean | void,
    @MedusaContext() sharedContext: Context = {},
  ) {
    const manager = sharedContext.transactionManager as unknown as {
      execute: (sql: string, params: unknown[]) => Promise<unknown>;
    };
    await manager.execute(
      `select pg_advisory_xact_lock(hashtext('technova.product_attributes'), hashtext(?))`,
      [productId],
    );
    const keys = Object.keys(values);
    const attributes = keys.length
      ? await this.listAttributes({ key: keys }, {}, sharedContext)
      : [];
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

    const existing = await this.listProductAttributeValues(
      { product_id: productId },
      { relations: ["attribute"] },
      sharedContext,
    );
    if (check?.(existing) === false) return existing;
    const byAttr = new Map(existing.map((v) => [v.attribute_id, v.id]));
    const toDelete = existing.filter((v) => !rows.some((r) => r.attribute_id === v.attribute_id));
    if (toDelete.length) {
      await this.deleteProductAttributeValues(
        toDelete.map((v) => v.id),
        sharedContext,
      );
    }

    const toUpdate = rows.filter((r) => byAttr.has(r.attribute_id));
    const toCreate = rows.filter((r) => !byAttr.has(r.attribute_id));
    if (toUpdate.length) {
      await this.updateProductAttributeValues(
        toUpdate.map((r) => ({ id: byAttr.get(r.attribute_id)!, ...r })),
        sharedContext,
      );
    }
    if (toCreate.length) await this.createProductAttributeValues(toCreate, sharedContext);
    return this.listProductAttributeValues(
      { product_id: productId },
      { relations: ["attribute"] },
      sharedContext,
    );
  }

  /**
   * Writes attribute definition changes in one transaction (issue 1500: an attribute and the rest
   * of its spec group), so a failure leaves every attribute as it was. Each entry's plain fields
   * are written first, then its `spec_group`: Medusa merges a JSON column on update, so a group
   * is cleared before it is written (a Bangla label left out must go).
   * `label` cannot be null, so a Bangla label left out is written as "" (no label).
   */
  @InjectTransactionManager()
  async writeAttributeChanges(
    changes: ({ id: string } & Record<string, unknown>)[],
    @MedusaContext() sharedContext: Context = {},
  ) {
    for (const { spec_group, ...fields } of changes) {
      if (fields.label) fields.label = { bn: "", ...(fields.label as Record<string, unknown>) };
      if (Object.keys(fields).length > 1) await this.updateAttributes(fields, sharedContext);
      if (spec_group === undefined) continue;
      await this.updateAttributes({ id: fields.id, spec_group: null }, sharedContext);
      if (spec_group) {
        await this.updateAttributes(
          { id: fields.id, spec_group: spec_group as Record<string, unknown> },
          sharedContext,
        );
      }
    }
  }
}

export default AttributeModuleService;
