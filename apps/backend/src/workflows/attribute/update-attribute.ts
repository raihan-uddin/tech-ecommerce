import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAudits, type AuditActor } from "../../lib/audit/record";
import { DOOR_FACTS_MESSAGE, isDoorAttribute } from "../../lib/builder/attribute-rules";
import { ATTRIBUTE_MODULE } from "../../modules/attribute";
import type AttributeModuleService from "../../modules/attribute/service";

// Edit a spec attribute's definition (issue 1125): its English and Bangla label, its unit and,
// for enum / enum_multi, its options (value + labels). The key and the type never change (values,
// filters and the Package Builder rules read them). An option value may be added or relabelled;
// removing one that products still use is refused, so no product is left with a value the shop
// no longer knows. A spec group (issue 1500) has one label and rank: saving a group with a changed
// label or rank changes it on every attribute in that group. Audited fail-closed as
// `attribute.update`, one entry per attribute changed.

export type L10n = { en: string; bn?: string };
export type AttributeOption = { value: string; label: L10n };

export type Better = "higher" | "lower";
export type SpecGroup = { key: string; label: L10n; rank: number };

type Input = {
  id: string;
  label?: L10n;
  unit?: string | null;
  better?: Better | null;
  options?: AttributeOption[];
  spec_group?: SpecGroup | null;
  actor: AuditActor;
  /** The actor has `builder.edit`; without it a door attribute is refused (issue 606). */
  may_edit_door_facts: boolean;
};

type Def = {
  id: string;
  key: string;
  type: string;
  label: L10n;
  unit: string | null;
  better: Better | null;
  options: AttributeOption[] | null;
  spec_group: SpecGroup | null;
};

type Audit = { entity_id: string; before: Record<string, unknown>; after: Record<string, unknown> };
type Output = { attribute: Def; audits: Audit[] };
type Undo = ({ id: string } & Record<string, unknown>)[];

const FIELDS = ["id", "key", "type", "label", "unit", "better", "options", "spec_group"];

const sameGroup = (a: SpecGroup | null | undefined, b: SpecGroup) =>
  a?.key === b.key &&
  a.rank === b.rank &&
  a.label?.en === b.label.en &&
  (a.label?.bn ?? "") === (b.label.bn ?? "");

/** The audit log masks any field named `key`, so a group's key is logged as `group`. */
const auditGroup = (g: SpecGroup | null | undefined) =>
  g ? { group: g.key, label: g.label, rank: g.rank } : null;
const forAudit = (v: Record<string, unknown>) =>
  "spec_group" in v ? { ...v, spec_group: auditGroup(v.spec_group as SpecGroup | null) } : v;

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

/**
 * JSON with object keys sorted, so the same value compares equal whatever its key order. An empty
 * Bangla label (a removed one is stored as "") equals none.
 */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x)
            .filter(([k, value]) => !(k === "bn" && value === ""))
            .sort(([a], [b]) => a.localeCompare(b)),
        )
      : x,
  );

/** Whether a field's new value is what is stored already. */
const unchanged = (field: string, now: unknown, next: unknown) =>
  field === "spec_group"
    ? next === null
      ? now === null || now === undefined
      : sameGroup(now as SpecGroup | null, next as SpecGroup)
    : stable(now ?? null) === stable(next ?? null);

const updateStep = createStep(
  "update-attribute-definition",
  async (input: Input, { container }) => {
    const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
    const [def] = (await service.listAttributes(
      { id: input.id },
      { select: FIELDS, take: 1 },
    )) as unknown as Def[];
    if (!def) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Attribute not found");
    // Swapped option names would make staff fill in the wrong fact about a lock.
    if (!input.may_edit_door_facts && isDoorAttribute(def.key)) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, DOOR_FACTS_MESSAGE);
    }

    const change: Partial<Pick<Def, "label" | "unit" | "better" | "options" | "spec_group">> = {};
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
    if (input.spec_group !== undefined) change.spec_group = input.spec_group;
    // Only the fields that really change are written and audited.
    for (const k of Object.keys(change) as (keyof typeof change)[]) {
      if (unchanged(k, def[k], change[k])) delete change[k];
    }

    // The other attributes in this group whose label or rank differ from the one saved.
    const group = input.spec_group;
    const siblings = group
      ? (
          (await service.listAttributes(
            {},
            { select: ["id", "key", "spec_group"], take: null },
          )) as unknown as Pick<Def, "id" | "key" | "spec_group">[]
        ).filter(
          (a) =>
            a.id !== def.id && a.spec_group?.key === group.key && !sameGroup(a.spec_group, group),
        )
      : [];

    const before = Object.fromEntries(Object.keys(change).map((k) => [k, def[k as keyof Def]]));
    const undo: Undo = [];
    // `attribute` holds the key: a field named `key` is masked by the audit log.
    const audits: Audit[] = [];
    const writes: Undo = [];
    // Nothing changed on this attribute: no write and no audit entry.
    if (Object.keys(change).length) {
      writes.push({
        id: def.id,
        ...change,
        ...(change.options ? {} : { options: def.options }),
      });
      undo.push({ id: def.id, ...before });
      audits.push({
        entity_id: def.id,
        before: forAudit({ attribute: def.key, ...before }),
        after: forAudit({ attribute: def.key, ...change }),
      });
    }
    for (const s of siblings) {
      writes.push({ id: s.id, spec_group: group });
      undo.push({ id: s.id, spec_group: s.spec_group });
      audits.push({
        entity_id: s.id,
        before: forAudit({ attribute: s.key, spec_group: s.spec_group }),
        after: forAudit({ attribute: s.key, spec_group: group }),
      });
    }
    // This attribute and the rest of its group in one transaction.
    if (writes.length) await service.writeAttributeChanges(writes);
    const out: Output = { attribute: { ...def, ...change }, audits };
    return new StepResponse(out, undo);
  },
  async (undo, { container }) => {
    if (!undo?.length) return;
    await container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE).writeAttributeChanges(undo);
  },
);

// One write for every entry; a failure undoes the change (fail-closed).
const recordAttributeAuditsStep = createStep(
  "record-attribute-audits",
  async (input: { actor: AuditActor; audits: Audit[] }, { container }) => {
    await recordAudits(
      container,
      input.actor,
      input.audits.map((a) => ({ action: "attribute.update", entity_type: "attribute", ...a })),
    );
    return new StepResponse(null);
  },
);

export const updateAttributeWorkflow = createWorkflow("update-attribute", (input: Input) => {
  const result = updateStep(input);
  recordAttributeAuditsStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      audits: result.audits,
    })),
  );
  return new WorkflowResponse(transform({ result }, ({ result }) => result.attribute));
});
