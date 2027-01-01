import type { MedusaContainer } from "@medusajs/framework/types";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchPriceListPricesWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import {
  assertSaneTiers,
  ensureBulkList,
  readVariantTiers,
  tierPrices,
  type Tier,
} from "../../lib/quantity-prices";
import { syncSearchStep } from "../search/sync-search-step";

// Bulk prices of one variant (issue 905, `prices.edit`): replaces the variant's tiers in the
// bulk price list (lib/quantity-prices.ts). Audited fail-closed as `price.bulk.update`.

type Input = {
  variant_id: string;
  tiers: Tier[];
  /** The Owner's reason for a price below the minimum margin (issue 2435), when one was needed. */
  reason?: string | null;
  actor: AuditActor;
};

async function replaceTiers(
  container: MedusaContainer,
  variantId: string,
  tiers: Tier[],
  { check = true } = {},
) {
  const current = await readVariantTiers(container, variantId);
  if (check) assertSaneTiers(tiers, current.amount);
  if (!tiers.length && !current.price_ids.length) return current;
  // A row that stays (same "from" quantity) is changed in place, never deleted and created in one
  // call: Medusa takes a created price with the quantities of a saved one for that price, and the
  // delete then removes it (issue 2436).
  const ids = new Map(current.tiers.map((t, i) => [t.min_quantity, current.price_ids[i]!]));
  const rows = tierPrices(tiers).map((p) => ({ variant_id: variantId, ...p }));
  const kept = new Set(tiers.map((t) => ids.get(t.min_quantity)));
  await batchPriceListPricesWorkflow(container).run({
    input: {
      data: {
        id: await ensureBulkList(container, current.lists),
        create: rows.filter((r) => !ids.has(r.min_quantity)),
        update: rows.flatMap((r) => {
          const id = ids.get(r.min_quantity);
          // Without rules: one made in Medusa's own page can have a region, and the card cannot show it.
          return id ? [{ id, ...r, rules: {} }] : [];
        }),
        delete: current.price_ids.filter((id) => !kept.has(id)),
      },
    },
  });
  return current;
}

const setTiersStep = createStep(
  "update-variant-quantity-prices",
  async ({ variant_id, tiers }: Input, { container }) => {
    const sorted = [...tiers].sort((a, b) => a.min_quantity - b.min_quantity);
    const before = await replaceTiers(container, variant_id, sorted);
    return new StepResponse(
      { before: { tiers: before.tiers }, after: { tiers: sorted } },
      { variant_id, tiers: before.tiers },
    );
  },
  async (undo, { container }) => {
    // The old rows as they were, also when the normal price has gone below them since.
    if (undo) await replaceTiers(container, undo.variant_id, undo.tiers, { check: false });
  },
);

export const updateVariantQuantityPricesWorkflow = createWorkflow(
  "update-variant-quantity-prices",
  (input: Input) => {
    const result = setTiersStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "price.bulk.update",
        entity_type: "product_variant",
        entity_id: input.variant_id,
        before: result.before,
        after: {
          ...result.after,
          ...(input.reason ? { below_margin_reason: input.reason } : {}),
        },
      })),
    );
    syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
    return new WorkflowResponse(result);
  },
);
