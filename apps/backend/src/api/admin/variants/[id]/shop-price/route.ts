import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  MAX_SHOP_PRICE,
  setVariantShopPriceWorkflow,
} from "../../../../../workflows/pricing/set-variant-shop-price";
import { GET } from "../pricing/route";

export const SetShopPriceBody = z
  .object({ amount: z.number().max(MAX_SHOP_PRICE), remove_region: z.boolean().optional() })
  .strict();

/**
 * POST /admin/variants/:id/shop-price {amount, remove_region?} (issue 2311, `catalogue.edit` +
 * `prices.edit`): sets the variant's shop price ("Price BDT") and keeps every other price;
 * `remove_region: true` also removes "Price Bangladesh". Refused while call for price is on.
 * Audited `price.update`. Answers like GET /admin/variants/:id/pricing.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetShopPriceBody>>,
  res: MedusaResponse,
) {
  await setVariantShopPriceWorkflow(req.scope).run({
    input: {
      variant_id: req.params.id!,
      amount: req.validatedBody.amount,
      remove_region: req.validatedBody.remove_region ?? false,
      actor: auditActor(req),
    },
  });
  return GET(req, res);
}
