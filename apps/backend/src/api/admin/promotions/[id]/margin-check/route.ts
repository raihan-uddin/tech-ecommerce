import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { checkPromotion, savedPromotion } from "../../../../../lib/margin-check";

/**
 * GET /admin/promotions/:id/margin-check (Owner, like every promotion route; issue 352): the
 * products this promotion sells below cost plus the minimum margin → `{margin_check}`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const promotion = await savedPromotion(req.scope, req.params.id!);
  res.json({ margin_check: await checkPromotion(req.scope, promotion) });
}
