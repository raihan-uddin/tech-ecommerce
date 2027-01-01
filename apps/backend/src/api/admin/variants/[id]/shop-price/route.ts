import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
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
    // The card price in the same save (owner, 1 Jan 2027); null removes it.
    card_amount: z.number().int().positive().nullable().optional(),
  })
  .strict();

/**
 * POST /admin/variants/:id/shop-price {amount, remove_region?, call_for_price?, card_amount?}
 * (issue 2311,
 * `catalogue.edit` + `prices.edit`): sets the variant's shop price ("Price BDT") and keeps every
 * other price; `remove_region: true` also removes "Price Bangladesh". Refused while call for price
 * is on, unless `call_for_price: false` switches it off in the same save (issue 2350). Refused
 * when the new price customers pay leaves the card price outside 1–1.5 × it, unless
 * `card_amount` sets a card price that fits (checked against the new price) or removes it (null)
 * in the same save. Audited
 * `price.update`. Answers like GET /admin/variants/:id/pricing.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetShopPriceBody>>,
  res: MedusaResponse,
) {
  const variant_id = req.params.id!;
  // One price save of a variant at a time, with /pricing (issue 2377).
  await withVariantPriceLock(req.scope, variant_id, () =>
    setVariantShopPriceWorkflow(req.scope).run({
      input: {
        variant_id,
        amount: req.validatedBody.amount,
        remove_region: req.validatedBody.remove_region ?? false,
        call_for_price_off: req.validatedBody.call_for_price === false,
        ...(req.validatedBody.card_amount === undefined
          ? {}
          : { card_amount: req.validatedBody.card_amount }),
        actor: auditActor(req),
      },
    }),
  );
  return GET(req, res);
}
