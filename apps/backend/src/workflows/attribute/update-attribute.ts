import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { ATTRIBUTE_MODULE } from "../../modules/attribute";
import type AttributeModuleService from "../../modules/attribute/service";

// Edit a spec attribute's definition (issue 1125): its English and Bangla label, its unit and,
// for enum / enum_multi, its options (value + labels). The key and the type never change (values,
// filters and the Package Builder rules read them). An option value may be added or relabelled;
// removing one that products still use is refused, so no product is left with a value the shop
// no longer knows. Audited fail-closed as `attribute.update`.

export type L10n = { en: string; bn?: string };
export type AttributeOption = { value: string; label: L10n };

export type Better = "higher" | "lower";

type Input = {
  id: string;
  label?: L10n;
  unit?: string | null;
  better?: Better | null;
  options?: AttributeOption[];
  actor: AuditActor;
};

type Def = {
  id: string;
  key: string;
  type: string;
  label: L10n;
  unit: string | null;
  better: Better | null;
  options: AttributeOption[] | null;
};

type Output = { attribute: Def; before: Record<string, unknown>; after: Record<string, unknown> };

const FIELDS = ["id", "key", "type", "label", "unit", "better", "options"];

/** Option values that products use and the new list leaves out, with how many products. */
export function removedInUse(
  before: readonly AttributeOption[] | null,
  after: readonly AttributeOption[],
  used: ReadonlyMap<string, number>,
): { value: string; products: number }[] {
  const kept = new Set(after.map((o) => o.value));
  return (before ?? [])
    .filter((o) => !kept.has(o.value) && (used.get(o.value) ?? 0) > 0)
    .map((o) => ({ value: o.value, products: used.get(o.value)! }));
}

const updateStep = createStep(
  "update-attribute-definition",
  async (input: Input, { container }) => {
    const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
    const [def] = (await service.listAttributes(
      { id: input.id },
      { select: FIELDS, take: 1 },
    )) as unknown as Def[];
    if (!def) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Attribute not found");

    const change: Partial<Pick<Def, "label" | "unit" | "better" | "options">> = {};
    if (input.label) change.label = input.label;
    if (input.unit !== undefined) change.unit = input.unit;
    if (input.better !== undefined) {
      // Only numbers compare (issue 194): "2MP vs 4MP" yes, "Bullet vs Dome" no.
      if (input.better !== null && def.type !== "number") {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Only a number attribute can say which way is better",
        );
      }
      change.better = input.better;
    }
    if (input.options) {
      if (def.type !== "enum" && def.type !== "enum_multi") {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Only a list attribute (enum) has options",
        );
      }
      const values = input.options.map((o) => o.value);
      if (new Set(values).size !== values.length) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Each option value may appear once");
      }
      // How many products use each value now.
      const rows = (await service.listProductAttributeValues(
        { attribute_id: def.id },
        { select: ["value_text", "value_list"], take: null },
      )) as unknown as { value_text: string | null; value_list: string[] | null }[];
      const used = new Map<string, number>();
      for (const r of rows) {
        for (const v of r.value_list ?? (r.value_text ? [r.value_text] : [])) {
          used.set(v, (used.get(v) ?? 0) + 1);
        }
      }
      const blocked = removedInUse(def.options, input.options, used);
      if (blocked.length) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Still used by products: ${blocked.map((b) => `${b.value} (${b.products})`).join(", ")}. Change those products first.`,
        );
      }
      change.options = input.options;
    }

    const before = Object.fromEntries(Object.keys(change).map((k) => [k, def[k as keyof Def]]));
    if (JSON.stringify(before) === JSON.stringify(change)) {
      const same: Output = { attribute: def, before: {}, after: {} };
      return new StepResponse(same, null as Record<string, unknown> | null);
    }
    await service.updateAttributes({
      id: def.id,
      ...change,
      options: (change.options ?? def.options) as unknown as Record<string, unknown> | null,
    });
    // `attribute` holds the key: a field named `key` is masked by the audit log.
    const out: Output = {
      attribute: { ...def, ...change },
      before: { attribute: def.key, ...before },
      after: { attribute: def.key, ...change },
    };
    return new StepResponse(out, { id: def.id, ...before } as Record<string, unknown> | null);
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
      .updateAttributes(undo as { id: string });
  },
);

export const updateAttributeWorkflow = createWorkflow("update-attribute", (input: Input) => {
  const result = updateStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "attribute.update",
      entity_type: "attribute",
      entity_id: input.id,
      before: result.before,
      after: result.after,
    })),
  );
  return new WorkflowResponse(transform({ result }, ({ result }) => result.attribute));
});
