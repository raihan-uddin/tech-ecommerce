import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { advanceState, recordAdvance } from "../../../../../lib/cash-advance";

/** Whole taka. `open` = the amount still open that the page showed. */
export const AdvanceBody = z
  .object({ amount: z.number().int().positive(), open: z.number().int().positive() })
  .strict();

/**
 * GET /admin/orders/:id/advance (`orders.view`, issue 1921) — `advance`: the advance of a cash on
 * delivery order and whether one can be recorded now (`can`); null for any other order.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ advance: await advanceState(req.scope, req.params.id!) });
}

/**
 * POST /admin/orders/:id/advance {amount, open} (`payments.mark_paid`), under the order's lock: money
 * the customer paid before the delivery. 409 with nothing recorded when the parcel has left, the amounts
 * changed, or an online payment has no answer yet.
 */
export async function POST(req: MedusaRequest<z.infer<typeof AdvanceBody>>, res: MedusaResponse) {
  const refused = await recordAdvance(
    req.scope,
    req.params.id!,
    req.validatedBody,
    auditActor(req),
  );
  if (refused) return res.status(409).json({ type: "not_allowed", ...refused });
  res.json({ recorded: req.validatedBody.amount });
}
