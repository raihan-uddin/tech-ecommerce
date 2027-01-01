import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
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
  readVariantTiers,
  tierPrices,
  type Tier,
} from "../../lib/quantity-prices";
import { syncSearchStep } from "../search/sync-search-step";

// Bulk prices of one variant (issue 905, `prices.edit`): replaces the variant's tiers in the
// bulk price list (lib/quantity-prices.ts). Audited fail-closed as `price.bulk.update`.

type Input = {
  variant_id: string;
  /** The bulk price list (`ensureBulkList`). */
  price_list_id: string;
  tiers: Tier[];
  /** The Owner's reason for a price below the minimum margin (issue 2435), when one was needed. */
  reason?: string | null;
  actor: AuditActor;
};

type Row = Record<string, unknown> & { id: string };
/** The variant's rows in the bulk lists and their rules, every column, to put them back exactly. */
type Undo = { price_ids: string[]; prices: Row[]; rules: Row[]; variant_id: string };

const setTiersStep = createStep(
  "update-variant-quantity-prices",
  async ({ variant_id, price_list_id, tiers }: Input, { container }) => {
    const sorted = [...tiers].sort((a, b) => a.min_quantity - b.min_quantity);
    const current = await readVariantTiers(container, variant_id);
    assertSaneTiers(sorted, current.amount);
    const result = { before: { tiers: current.tiers }, after: { tiers: sorted } };
    if (!sorted.length && !current.price_ids.length) return new StepResponse(result, null);
    const knex = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
    const undo: Undo = {
      variant_id,
      price_ids: current.price_ids,
      prices: await knex("price").whereIn("id", current.price_ids),
      rules: await knex("price_rule")
        .whereIn("price_id", current.price_ids)
        .whereNull("deleted_at"),
    };
    try {
      await writeTiers(container, variant_id, price_list_id, sorted, current);
    } catch (err) {
      // The step has not finished, so its own undo does not run.
      await putBack(container, undo);
      throw err;
    }
    return new StepResponse(result, undo);
  },
  async (undo, { container }) => {
    if (undo) await putBack(container, undo);
  },
);

async function writeTiers(
  container: MedusaContainer,
  variantId: string,
  listId: string,
  tiers: Tier[],
  current: Awaited<ReturnType<typeof readVariantTiers>>,
) {
  // A row that stays (same "from" quantity) is changed in place, never deleted and created in one
  // call: Medusa takes a created price with the quantities of a saved one for that price, and the
  // delete then removes it (issue 2436). Of two rows at one quantity the cheaper one stays: it is
  // the one customers pay. The other goes first, or Medusa can take the one for the other.
  const ids = new Map<number, string>();
  const twice: string[] = [];
  for (const [i, t] of current.tiers.entries()) {
    if (ids.has(t.min_quantity)) twice.push(current.price_ids[i]!);
    else ids.set(t.min_quantity, current.price_ids[i]!);
  }
  if (twice.length) await container.resolve(Modules.PRICING).softDeletePrices(twice);
  const rows = tierPrices(tiers).map((p) => ({ variant_id: variantId, ...p }));
  const kept = new Set(tiers.map((t) => t.min_quantity));
  await batchPriceListPricesWorkflow(container).run({
    input: {
      data: {
        id: listId,
        create: rows.filter((r) => !ids.has(r.min_quantity)),
        update: rows.flatMap((r) => {
          const id = ids.get(r.min_quantity);
          // Without rules: one made in Medusa's own page can have a region, and the card cannot show it.
          return id ? [{ id, ...r, rules: {} }] : [];
        }),
        delete: [...ids].filter(([min]) => !kept.has(min)).map(([, id]) => id),
      },
    },
  });
}

/** The old rows as they were, and none of the new ones. Together or not at all. */
async function putBack(container: MedusaContainer, { variant_id, price_ids, prices, rules }: Undo) {
  const added = (await readVariantTiers(container, variant_id)).price_ids.filter(
    (id) => !price_ids.includes(id),
  );
  const knex = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  await knex.transaction(async (trx: typeof knex) => {
    await trx("price").whereIn("id", added).update({ deleted_at: new Date() });
    for (const { id, ...row } of prices) await trx("price").where({ id }).update(row);
    await trx("price_rule").whereIn("price_id", price_ids).delete();
    if (rules.length) await trx("price_rule").insert(rules);
  });
}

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
