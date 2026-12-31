import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { CASH_CHANGED, giveUpDelivery } from "../../../../../lib/cash-payment";

/** `amount`: whole taka, as the Owner confirmed it. */
export const GiveUpDeliveryBody = z
  .object({ amount: z.number().int().min(1), note: z.string().trim().min(1).max(500) })
  .strict();

/**
 * POST /admin/orders/:id/give-up-delivery {amount, note} (the Owner, issue 1942): the goods of a cash
 * on delivery order came back and the customer paid nothing. Takes the delivery charge off the order,
 * under its lock: 200, or 409 with nothing saved. Never refunds.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof GiveUpDeliveryBody>>,
  res: MedusaResponse,
) {
  if (await giveUpDelivery(req.scope, req.params.id!, req.validatedBody, auditActor(req))) {
    return res.json({ given_up: req.validatedBody.amount });
  }
  res.status(409).json({ type: "not_allowed", code: "cash_changed", message: CASH_CHANGED });
}
