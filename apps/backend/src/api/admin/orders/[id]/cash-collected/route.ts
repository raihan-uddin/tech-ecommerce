import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { openCash, recordCollected } from "../../../../../lib/cash-payment";

/** Whole taka; 0 = the customer paid nothing, when the order owes nothing any more. */
export const CashCollectedBody = z
  .object({
    amount: z.number().int().min(0),
    /** Another parcel is still on its way, but brings no more cash: `refunds.create` too (the Owner). */
    parcel_lost: z.literal(true).optional(),
  })
  .strict();

const NOTHING_RECORDED =
  "Nothing was recorded. The amounts of this order have changed, or the money is already recorded. Load this page again. / " +
  "কিছু রেকর্ড হয়নি। এই অর্ডারের টাকার অঙ্ক বদলেছে, অথবা টাকা আগেই রেকর্ড হয়েছে। পেজটি আবার লোড করুন।";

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
 * POST /admin/orders/:id/cash-collected {amount, parcel_lost?} (`payments.mark_paid`) — only for such an order,
 * under its lock, and only one of these two amounts: 200, or 409 with nothing recorded.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CashCollectedBody>>,
  res: MedusaResponse,
) {
  const { amount, parcel_lost } = req.validatedBody;
  if (await recordCollected(req.scope, req.params.id!, amount, auditActor(req), parcel_lost)) {
    return res.json({ recorded: amount });
  }
  res.status(409).json({ type: "not_allowed", code: "cash_changed", message: NOTHING_RECORDED });
}
