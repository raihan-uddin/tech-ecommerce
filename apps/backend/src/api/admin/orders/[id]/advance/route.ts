import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { advanceState, recordAdvance } from "../../../../../lib/cash-advance";
import { CASH_CHANGED } from "../../../../../lib/cash-payment";

/** Whole taka. `open` = the amount still open that the page showed. */
export const AdvanceBody = z
  .object({ amount: z.number().int().positive(), open: z.number().int().positive() })
  .strict();

/**
 * GET /admin/orders/:id/advance (`orders.view`, issue 1921) — `advance`: what an advance can still be
 * recorded for on a cash on delivery order whose parcel has not left; null for any other order.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ advance: await advanceState(req.scope, req.params.id!) });
}

/**
 * POST /admin/orders/:id/advance {amount, open} (`payments.mark_paid`), under the order's lock: money
 * the customer paid before the delivery. 409 with nothing recorded when the parcel has left, or when
 * the amounts changed.
 */
export async function POST(req: MedusaRequest<z.infer<typeof AdvanceBody>>, res: MedusaResponse) {
  const done = await recordAdvance(req.scope, req.params.id!, req.validatedBody, auditActor(req));
  if (done === "recorded") return res.json({ recorded: req.validatedBody.amount });
  res.status(409).json({
    type: "not_allowed",
    ...(done === "changed"
      ? { code: "cash_changed", message: CASH_CHANGED }
      : { code: "parcel_sent", message: done.sent }),
  });
}
