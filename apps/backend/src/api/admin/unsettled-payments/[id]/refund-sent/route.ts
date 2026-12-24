import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  refundSentByHand,
  type RefundSentResult,
} from "../../../../../lib/payments/unsettled-payments";
import { refuseUnlessStaff } from "../../staff-only";

export const RefundSentBody = z
  .object({
    amount: z.number().positive().multipleOf(0.01),
    refund_reference: z.string().trim().min(3).max(100),
  })
  .strict();

export const REFUND_SENT_REFUSED: Record<Exclude<RefundSentResult, "recorded">, string> = {
  gone:
    "Nothing of this payment is left to refund: it was already recorded, or its order was placed. Reload the page. / " +
    "এই পেমেন্টে রিফান্ডের আর কিছু বাকি নেই: আগেই রেকর্ড করা হয়েছে, অথবা এর অর্ডার তৈরি হয়ে গেছে। পেজটি রিলোড করুন।",
  too_much:
    "That is more than what is left of this payment. Nothing was recorded. / " +
    "এই পেমেন্টে যত টাকা বাকি আছে, এটি তার চেয়ে বেশি। কিছু রেকর্ড করা হয়নি।",
  repeated:
    "A refund with this reference is already recorded for this payment. / " +
    "এই রেফারেন্সের রিফান্ড এই পেমেন্টে আগেই রেকর্ড করা হয়েছে।",
  unclear:
    "An earlier refund of this payment is unclear. Answer that one first, on this page. / " +
    "এই পেমেন্টের আগের একটি রিফান্ড অস্পষ্ট। আগে এই পেজে সেটির উত্তর দিন।",
  order_change_open:
    "Confirm or cancel the open return or change first. / " +
    "এই অর্ডারে একটি রিটার্ন বা পরিবর্তন এখনো চলমান। আগে সেটি কনফার্ম বা বাতিল করুন।",
};

/**
 * POST /admin/unsettled-payments/:id/refund-sent {amount, refund_reference} (`refunds.create`):
 * staff sent this money back from the merchant panel. Recorded and audited; no gateway is
 * called. 409 with the reason when there is nothing (or less) left to refund.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof RefundSentBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const { amount, refund_reference } = req.validatedBody;
  const result = await refundSentByHand(req.params.id!, amount, refund_reference, actor);
  if (result === "recorded") {
    res.json({ ok: true });
    return;
  }
  res.status(409).json({ type: "not_allowed", code: result, message: REFUND_SENT_REFUSED[result] });
}
