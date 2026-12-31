import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { openCash, recordCollected } from "../../../../../lib/cash-payment";

/** Whole taka; `amount` 0 = the customer paid nothing, when the order owes nothing any more. */
export const CashCollectedBody = z
  .object({
    amount: z.number().int().min(0),
    /** The open amount that the page showed. */
    open: z.number().int().positive(),
    /** Another parcel is still on its way, but brings no more cash: `refunds.create` too (the Owner). */
    parcel_lost: z.literal(true).optional(),
  })
  .strict();

/**
 * GET /admin/orders/:id/cash-collected (`orders.view`, issue 1845) — `cash`: what is `open` to record
 * on an order paid by hand, what it `owed` now and what to record next; null when nothing is open. More
 * open than owed = the total went down after the parcel left, so staff say below which of the two the
 * customer paid, but not while another parcel with cash is on its way (`waiting`).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ cash: await openCash(req.scope, req.params.id!) });
}

/**
 * POST /admin/orders/:id/cash-collected {amount, open, parcel_lost?} (`payments.mark_paid`), after the
 * delivery and under the order's lock: only the amount to record next, or one of those two. 200, or 409
 * with nothing recorded: `not_delivered` (the money comes with a parcel still to come), `cash_changed`, also
 * when `open` is not what is open now, or `look_first`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CashCollectedBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  const refused = await recordCollected(req.scope, req.params.id!, req.validatedBody, actor);
  if (refused) return res.status(409).json({ type: "not_allowed", ...refused });
  res.json({ recorded: req.validatedBody.amount });
}
