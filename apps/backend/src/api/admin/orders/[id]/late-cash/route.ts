import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { CASH_CHANGED } from "../../../../../lib/cash-payment";
import { recordLateCash } from "../../../../../lib/late-cash";

/** Whole taka. `payment_id` and `missing` as the row of `paid_less` in GET /admin/cod-cash says. */
export const LateCashBody = z
  .object({
    payment_id: z.string().min(1),
    amount: z.number().int().positive(),
    missing: z.number().int().positive(),
  })
  .strict();

/**
 * POST /admin/orders/:id/late-cash {payment_id, amount, missing} (`payments.mark_paid`, issue 1965),
 * under the order's lock: money that came in after staff recorded that the customer paid less. Never
 * more than is missing. 409 with nothing recorded when the amounts changed.
 */
export async function POST(req: MedusaRequest<z.infer<typeof LateCashBody>>, res: MedusaResponse) {
  if (await recordLateCash(req.scope, req.params.id!, req.validatedBody, auditActor(req))) {
    return res.json({ recorded: req.validatedBody.amount });
  }
  res.status(409).json({ type: "not_allowed", code: "cash_changed", message: CASH_CHANGED });
}
