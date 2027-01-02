import type { MedusaContainer } from "@medusajs/framework/types";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { contentSnapshot, isCleared } from "../../lib/page-content";
import { BRAND_MODULE } from "../../modules/brand";
import type BrandModuleService from "../../modules/brand/service";

// A brand page's own text (issue 164). `description` (the intro, `{en, bn}`) is the brand's own
// column; the rest lives in its `content` column under the keys the storefront reads. Only the
// keys sent change; "" or [] removes one. The audit entry (before and after of the keys sent)
// is written last, and a failed audit write puts the brand back.

type Pair = { en: string; bn: string };
type Content = Record<string, unknown>;

export type BrandContentInput = {
  brand_id: string;
  /** Validated by lib/page-content (`brand_content`): only the keys to change. */
  changes: Content;
  actor: AuditActor;
};

type Saved = { id: string; description: Pair | null; content: Content | null };

const brands = (c: MedusaContainer) => c.resolve<BrandModuleService>(BRAND_MODULE);

/**
 * The brand's new `content`: the keys sent merged over the saved ones, null when empty. A saved
 * null is a key removed earlier (see `contentWrite`) and is dropped.
 */
export function mergeBrandContent(saved: Content | null, changes: Content): Content | null {
  const next: Content = Object.fromEntries(
    Object.entries(saved ?? {}).filter(([, v]) => v !== null && v !== undefined),
  );
  for (const [k, v] of Object.entries(changes)) {
    if (isCleared(v)) delete next[k];
    else next[k] = v;
  }
  return Object.keys(next).length ? next : null;
}

/**
 * The value to save so the column ends up as `target`. Medusa's update merges a JSON column into
 * the saved object (MikroORM `mergeObjectProperties`), so a key left out would stay: each saved
 * key that `target` drops is sent as null. A null `target` replaces the whole column.
 */
export function contentWrite(saved: Content | null, target: Content | null): Content | null {
  if (!target) return null;
  const removed = Object.keys(saved ?? {}).filter((k) => !(k in target));
  return { ...Object.fromEntries(removed.map((k) => [k, null])), ...target };
}

/** An intro with neither language written is stored as no intro. */
const introOf = (d: Pair): Pair | null => (d.en || d.bn ? d : null);

const updateBrandContentStep = createStep(
  "update-brand-page-content",
  async ({ brand_id, changes }: BrandContentInput, { container }) => {
    const brand = (await brands(container).retrieveBrand(brand_id, {
      select: ["id", "handle", "description", "content"],
    })) as unknown as Saved & { handle: string };
    const { description, ...rest } = changes as Content & { description?: Pair };
    const update = {
      id: brand.id,
      ...(Object.keys(rest).length
        ? { content: contentWrite(brand.content, mergeBrandContent(brand.content, rest)) }
        : {}),
      ...(description ? { description: introOf(description) } : {}),
    };
    const saved = await brands(container).updateBrands(update);
    const keys = Object.keys(changes);
    // The undo writes the saved content back over what this step left.
    const previous: Saved = {
      id: brand.id,
      description: brand.description ?? null,
      content: contentWrite(
        update.content === undefined ? brand.content : update.content,
        brand.content ?? null,
      ),
    };
    return new StepResponse(
      {
        handle: brand.handle,
        // The next save's `expected_updated_at` (issue 394).
        updated_at: saved.updated_at,
        before: contentSnapshot({ ...brand.content, description: brand.description }, keys),
        after: contentSnapshot(changes, keys),
      },
      previous,
    );
  },
  async (previous, { container }) => {
    if (previous) await brands(container).updateBrands(previous);
  },
);

export const updateBrandContentWorkflow = createWorkflow(
  "update-brand-page-content",
  (input: BrandContentInput) => {
    const result = updateBrandContentStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "brand.content.update",
        entity_type: "brand",
        entity_id: input.brand_id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(
      transform({ result }, ({ result }) => ({
        handle: result.handle,
        content: result.after,
        updated_at: result.updated_at,
      })),
    );
  },
);
