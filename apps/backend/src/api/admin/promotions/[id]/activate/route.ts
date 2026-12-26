import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { checkPromotion, savedPromotion } from "../../../../../lib/margin-check";
import { assertPromotionCanWork } from "../../../../../lib/promotion-settings";
import { activatePromotionWorkflow } from "../../../../../workflows/promotions/activate-promotion";

export const ActivatePromotionBody = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

/**
 * POST /admin/promotions/:id/activate {reason} (Owner; issue 352): switches a promotion on although
 * it sells below cost plus the minimum margin, never one that cannot work in the shop (issue 2051). Audited as `promotions.activate` with the reason.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ActivatePromotionBody>>,
  res: MedusaResponse,
) {
  const promotion = await savedPromotion(req.scope, req.params.id!);
  if (promotion.status === "active") {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This promotion is already switched on.");
  }
  await assertPromotionCanWork(req.scope, promotion);
  const check = await checkPromotion(req.scope, promotion);
  await activatePromotionWorkflow(req.scope).run({
    input: {
      promotion: { id: promotion.id, code: promotion.code, status: promotion.status },
      reason: req.validatedBody.reason,
      products_below: check.products_below,
      products_already_below: check.products_already_below,
      products_not_checked: check.products_not_checked,
      actor: auditActor(req),
    },
  });
  res.json({ margin_check: check });
}
