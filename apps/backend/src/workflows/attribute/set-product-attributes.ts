import { isDeepStrictEqual } from "node:util";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { emitEventStep } from "@medusajs/medusa/core-flows";
import {
  ATTRIBUTES_CHANGED_MESSAGE,
  attributeValuesVersion,
  type StoredAttributeValue,
} from "../../lib/attribute-values-version";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { DOOR_FACTS_MESSAGE, doorFactsChanged } from "../../lib/builder/attribute-rules";
import { ATTRIBUTE_MODULE } from "../../modules/attribute";
import type AttributeModuleService from "../../modules/attribute/service";
import { syncSearchStep } from "../search/sync-search-step";

// Spec values of one product (#302): full replace, typed validation in the module service (one
// transaction). Audited fail-closed; `attribute.product.updated` lets search reindex the product.

export const ATTRIBUTE_PRODUCT_UPDATED = "attribute.product.updated";

/** values keyed by attribute key, as setProductAttributeValues takes them. */
type Input = {
  product_id: string;
  values: Record<string, unknown>;
  actor: AuditActor;
  /** The actor has `builder.edit`; without it a changed door fact is refused (issue 606). */
  may_edit_door_facts: boolean;
  /**
   * The version of the values the editor read (issue 2347); when the stored set has moved on, a
   * CONFLICT and nothing changes. Left out: not checked (Medusa's admin).
   */
  expected_version?: string;
};

type Row = {
  attribute: { key: string };
  value_text: string | null;
  value_list: string[] | null;
  value_number: unknown;
  value_bool: boolean | null;
};

/** {key: value} for the audit log, from stored rows. */
const snapshot = (rows: Row[]) =>
  Object.fromEntries(
    rows.map((r) => [
      r.attribute.key,
      r.value_list ??
        r.value_text ??
        (r.value_number !== null ? Number(r.value_number) : null) ??
        r.value_bool,
    ]),
  );

const setValuesStep = createStep(
  "set-product-attribute-values",
  async ({ product_id, values, may_edit_door_facts, expected_version }: Input, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product",
      fields: ["id"],
      filters: { id: product_id },
    });
    if (!data.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");

    const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
    let before: ReturnType<typeof snapshot> = {};
    // Compared with the values this write replaces, in its transaction: a door fact somebody else
    // saved a moment ago is not undone unnoticed.
    const rows = (await attributes.setProductAttributeValues(product_id, values, (existing) => {
      // Under the product's lock, in the write's transaction: of two saves sent with the same
      // version, the second sees the first one's values and is refused.
      if (
        expected_version !== undefined &&
        attributeValuesVersion(existing as StoredAttributeValue[]) !== expected_version
      ) {
        throw new MedusaError(MedusaError.Types.CONFLICT, ATTRIBUTES_CHANGED_MESSAGE);
      }
      before = snapshot(existing as Row[]);
      if (!may_edit_door_facts && doorFactsChanged(before, values)) {
        throw new MedusaError(MedusaError.Types.FORBIDDEN, DOOR_FACTS_MESSAGE);
      }
    })) as unknown as Row[];
    const after = snapshot(rows);
    return new StepResponse({ rows, before, after }, { product_id, before, after });
  },
  async (undo, { container }) => {
    if (!undo) return;
    // Only while the values are still the ones this save wrote: somebody else's save in between
    // stays (issue 1997). Compared in the write's own transaction.
    await container
      .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
      .setProductAttributeValues(undo.product_id, undo.before, (existing) => {
        if (isDeepStrictEqual(snapshot(existing as Row[]), undo.after)) return true;
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .warn(
            `[attributes] a failed save of product ${undo.product_id} was not undone: its values were saved again since`,
          );
        return false;
      });
  },
);

export const setProductAttributesWorkflow = createWorkflow(
  "set-product-attributes",
  (input: Input) => {
    const result = setValuesStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "product.attributes.update",
        entity_type: "product",
        entity_id: input.product_id,
        before: result.before,
        after: result.after,
      })),
    );
    emitEventStep({
      eventName: ATTRIBUTE_PRODUCT_UPDATED,
      data: transform({ input }, ({ input }) => ({ product_id: input.product_id })),
    });
    syncSearchStep(transform({ input }, ({ input }) => ({ product_ids: [input.product_id] })));
    return new WorkflowResponse(transform({ result }, ({ result }) => result.rows));
  },
);
