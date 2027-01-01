import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { checkMargin, MarginReason } from "../../../../../lib/price-margin-guard";
import {
  MAX_TIER_QUANTITY,
  MAX_TIERS,
  quantityPricesEnabled,
  readVariantTiers,
  tierPrices,
  type Tier,
} from "../../../../../lib/quantity-prices";
import { staffAccess } from "../../../../../lib/rbac/guard";
import { CURRENCY } from "../../../../../lib/seed-store";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import { updateVariantQuantityPricesWorkflow } from "../../../../../workflows/pricing/update-variant-quantity-prices";

/**
 * GET /admin/variants/:id/quantity-prices (`prices.view`, issue 905) → `{quantity_prices:
 * {enabled, amount, tiers: [{min_quantity, amount}]}}`: the variant's single-unit price and its
 * bulk prices in whole taka. A tier applies from its quantity up to the next tier. `enabled` is
 * the client's `features.quantityPrices`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [enabled, { amount, tiers }] = await Promise.all([
    quantityPricesEnabled(),
    readVariantTiers(req.scope, req.params.id!),
  ]);
  res.json({ quantity_prices: { enabled, amount, tiers } });
}

export const SetQuantityPricesBody = z
  .object({
    tiers: z
      .array(
        z
          .object({
            min_quantity: z.number().int().min(2).max(MAX_TIER_QUANTITY),
            amount: z.number().int().min(1),
          })
          .strict(),
      )
      .max(MAX_TIERS),
    /** Owner only (rbac/route-table.ts): go below cost plus the minimum margin (issue 2435). */
    below_margin_reason: MarginReason.optional(),
  })
  .strict();

/**
 * POST /admin/variants/:id/quantity-prices {tiers} (`prices.edit`): replaces the variant's bulk
 * prices; an empty list removes them. The cart charges them at once. A new or lower one below cost
 * plus the minimum margin: only the Owner, with `below_margin_reason` (409 `below_margin`
 * otherwise, issue 2435). Audited as `price.bulk.update`. Answers like GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetQuantityPricesBody>>,
  res: MedusaResponse,
) {
  if (!(await quantityPricesEnabled())) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Bulk prices are not switched on for this shop.",
    );
  }
  const variant_id = req.params.id!;
  const { tiers, below_margin_reason } = req.validatedBody;
  // Checked and saved under the variant's price lock, as its other price saves.
  const refusal = await withVariantPriceLock(req.scope, variant_id, async () => {
    const saved = await readVariantTiers(req.scope, variant_id);
    const withTiers = (rows: Tier[]) => [
      { currency_code: CURRENCY, amount: saved.amount! },
      ...tierPrices([...rows].sort((a, b) => a.min_quantity - b.min_quantity)),
    ];
    const margin = await checkMargin(
      req.scope,
      staffAccess(req),
      // Without a normal price the workflow refuses.
      saved.amount === null
        ? []
        : [{ variant_id, before: withTiers(saved.tiers), after: withTiers(tiers) }],
      below_margin_reason,
    );
    if (margin.refusal) return margin.refusal;
    await updateVariantQuantityPricesWorkflow(req.scope).run({
      input: {
        variant_id,
        tiers,
        reason: margin.approved ? below_margin_reason! : null,
        actor: auditActor(req),
      },
    });
    return null;
  });
  if (refusal) {
    res.status(409).json(refusal);
    return;
  }
  return GET(req, res);
}
