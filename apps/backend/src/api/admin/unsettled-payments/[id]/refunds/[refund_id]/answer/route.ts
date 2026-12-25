import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { releaseCartOf } from "../../../../../../../lib/cart-owner";
import { auditActor } from "../../../../../../../lib/audit/actor";
import { answerUnclearRefund } from "../../../../../../../lib/payments/unclear-refunds";
import { refuseUnlessStaff } from "../../../../staff-only";
import { REFUND_SENT_REFUSED } from "../../../refund-sent/route";

export const UnclearRefundBody = z.discriminatedUnion("sent", [
  z
    .object({
      sent: z.literal(true),
      refund_reference: z.string().trim().min(3).max(100),
      unlisted: z.boolean().optional(),
    })
    .strict(),
  z.object({ sent: z.literal(false), note: z.string().trim().min(3).max(500) }).strict(),
]);

const GONE =
  "This refund needs no answer any more: somebody answered it, or the shop found it at the gateway. Reload the page. / " +
  "এই রিফান্ডের উত্তর আর লাগবে না: কেউ আগেই উত্তর দিয়েছেন, অথবা শপ গেটওয়েতে সেটি খুঁজে পেয়েছে। পেজটি রিলোড করুন।";

/**
 * POST /admin/unsettled-payments/:id/refunds/:refund_id/answer (`refunds.create`): staff looked
 * in the merchant panel for a refund the gateway never confirmed.
 *
 * - `{sent: true, refund_reference}`: it is there. It is recorded. When the gateway (bKash) does
 *   not list it: `{ok: false, warning: "not_listed"}`, and `unlisted: true` records it anyway.
 * - `{sent: false, note}`: it is not there. Staff can refund the payment again.
 *
 * Audited; no gateway is asked to send anything. 409 with the reason when there is nothing to answer.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UnclearRefundBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const body = req.validatedBody;
  const result = await answerUnclearRefund(
    req.params.id!,
    req.params.refund_id!,
    body.sent
      ? { sent: true, reference: body.refund_reference, unlisted: body.unlisted }
      : { sent: false, note: body.note },
    actor,
  );
  if (result === "recorded") {
    if (body.sent) await releaseCartOf(req.scope, { paymentId: req.params.id! });
    res.json({ ok: true });
    return;
  }
  if (result === "not_listed") {
    res.json({ ok: false, warning: result });
    return;
  }
  const message = result === "gone" ? GONE : REFUND_SENT_REFUSED[result];
  res.status(409).json({ type: "not_allowed", code: result, message });
}
