import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  MAX_SHOP_PRICE,
  setVariantShopPriceWorkflow,
} from "../../../../../workflows/pricing/set-variant-shop-price";
import { GET } from "../pricing/route";

export const SetShopPriceBody = z
  .object({
    amount: z.number().max(MAX_SHOP_PRICE),
    remove_region: z.boolean().optional(),
    // Switches call for price off in the same save (issue 2350); only `false` is accepted.
    call_for_price: z.literal(false).optional(),
  })
  .strict();

/**
 * POST /admin/variants/:id/shop-price {amount, remove_region?, call_for_price?} (issue 2311,
 * `catalogue.edit` + `prices.edit`): sets the variant's shop price ("Price BDT") and keeps every
 * other price; `remove_region: true` also removes "Price Bangladesh". Refused while call for price
 * is on, unless `call_for_price: false` switches it off in the same save (issue 2350). Refused
 * when the new price customers pay leaves the card price outside 1–1.5 × it. Audited
 * `price.update`. Answers like GET /admin/variants/:id/pricing.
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
      call_for_price_off: req.validatedBody.call_for_price === false,
      actor: auditActor(req),
    },
  });
  return GET(req, res);
}
