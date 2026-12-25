import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { releaseCartOf } from "../../../../../lib/cart-owner";
import {
  refundSentByHand,
  type RefundSentResult,
} from "../../../../../lib/payments/unsettled-payments";
import { SENT_NOT_RECORDED } from "../../../../../lib/payments/section-titles";
import { refuseUnlessStaff } from "../../staff-only";

export const RefundSentBody = z
  .object({
    amount: z.number().positive().multipleOf(0.01),
    refund_reference: z.string().trim().min(3).max(100),
    unlisted: z.boolean().optional(),
  })
  .strict();

export const REFUND_SENT_REFUSED: Record<
  Exclude<RefundSentResult, "recorded" | "not_listed">,
  string
> = {
  gone:
    "Nothing was recorded: this payment has nothing left to refund. A refund was already recorded, or its order was placed. If you have just sent money, check the merchant panel and the order before you do anything else. Reload the page. / " +
    "কিছু রেকর্ড করা হয়নি: এই পেমেন্টে রিফান্ড করার আর কিছু বাকি নেই। রিফান্ড আগেই রেকর্ড করা হয়েছে, অথবা এর অর্ডার তৈরি হয়ে গেছে। এইমাত্র টাকা পাঠিয়ে থাকলে অন্য কিছু করার আগে মার্চেন্ট প্যানেল ও অর্ডারটি দেখুন। পেজটি রিলোড করুন।",
  too_much:
    "That is more than what is left of this payment. Nothing was recorded. / " +
    "এই পেমেন্টের যত টাকা রিফান্ড করা বাকি, এটি তার চেয়ে বেশি। কিছু রেকর্ড করা হয়নি।",
  repeated:
    "A refund with this reference is already recorded for this payment. / " +
    "এই রেফারেন্সের রিফান্ড এই পেমেন্টে আগেই রেকর্ড করা হয়েছে।",
  already_sent:
    `Nothing was recorded now. The gateway already sent an earlier refund of this payment. Do not send it again: record it first, on this page under “${SENT_NOT_RECORDED.en}”. / ` +
    `এখন কিছু রেকর্ড করা হয়নি। গেটওয়ে এই পেমেন্টের একটি রিফান্ড আগেই পাঠিয়েছে। সেটি আবার পাঠাবেন না: আগে এই পেজে “${SENT_NOT_RECORDED.bn}” অংশে রেকর্ড করুন।`,
  unclear:
    "It is not known whether an earlier refund of this payment was sent. Answer that first, on this page under “Was this refund sent?”. Nothing was recorded now. / " +
    "এই পেমেন্টের আগের একটি রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি। আগে এই পেজে “এই রিফান্ড কি পাঠানো হয়েছে?” অংশে উত্তর দিন। এখন কিছু রেকর্ড করা হয়নি।",
  order_change_open:
    "Confirm or cancel the open return or change first. / " +
    "এই অর্ডারে একটি রিটার্ন বা পরিবর্তন এখনো চলমান। আগে সেটি কনফার্ম বা বাতিল করুন।",
};

/**
 * POST /admin/unsettled-payments/:id/refund-sent {amount, refund_reference} (`refunds.create`):
 * staff sent this money back from the merchant panel. Recorded and audited; no gateway is asked
 * to send anything. 409 with the reason when there is nothing (or less) left to refund.
 *
 * `{ok: false, warning: "not_listed"}`: nothing was saved, because the gateway (bKash) does not
 * list a refund with this reference. The same request with `unlisted: true` saves it anyway.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof RefundSentBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const { amount, refund_reference, unlisted } = req.validatedBody;
  const result = await refundSentByHand(req.params.id!, amount, refund_reference, actor, unlisted);
  if (result === "not_listed") {
    res.json({ ok: false, warning: result });
    return;
  }
  if (result === "recorded") {
    await releaseCartOf(req.scope, { paymentId: req.params.id! });
    res.json({ ok: true });
    return;
  }
  res.status(409).json({ type: "not_allowed", code: result, message: REFUND_SENT_REFUSED[result] });
}
