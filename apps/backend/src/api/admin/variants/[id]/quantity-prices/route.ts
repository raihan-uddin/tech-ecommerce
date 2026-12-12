import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  MAX_TIER_QUANTITY,
  MAX_TIERS,
  quantityPricesEnabled,
  readVariantTiers,
} from "../../../../../lib/quantity-prices";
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
  })
  .strict();

/**
 * POST /admin/variants/:id/quantity-prices {tiers} (`prices.edit`): replaces the variant's bulk
 * prices; an empty list removes them. The cart charges them at once. Audited as
 * `price.bulk.update`. Answers like GET.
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
  await updateVariantQuantityPricesWorkflow(req.scope).run({
    input: { variant_id: req.params.id!, tiers: req.validatedBody.tiers, actor: auditActor(req) },
  });
  return GET(req, res);
}
