import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { countForOrder, type CountResult } from "../../../../../lib/payments/unsettled-payments";
import { refuseUnlessStaff } from "../../staff-only";

const REFUSED: Record<Exclude<CountResult, "counted">, string> = {
  gone:
    "Nothing of this payment is left to count: it was already counted or refunded. Reload the page. / " +
    "এই পেমেন্টের আর কিছু বাকি নেই: আগেই অর্ডারে ধরা বা রিফান্ড করা হয়েছে। পেজটি রিলোড করুন।",
  no_order:
    "This payment has no open order to count it for. Send it back from the merchant panel, then record it here. / " +
    "এই পেমেন্ট ধরার মতো কোনো চালু অর্ডার নেই। মার্চেন্ট প্যানেল থেকে ফেরত পাঠান, তারপর এখানে রেকর্ড করুন।",
  sent_out:
    "A parcel of this order is already booked or sent, and the cash is collected on delivery. The payment cannot be counted any more. Send it back from the merchant panel, then record it here. / " +
    "এই অর্ডারের পার্সেল আগেই বুক করা বা পাঠানো হয়েছে, আর ডেলিভারির সময় ক্যাশ নেওয়া হবে। পেমেন্টটি আর অর্ডারে ধরা যাবে না। মার্চেন্ট প্যানেল থেকে ফেরত পাঠান, তারপর এখানে রেকর্ড করুন।",
  does_not_fit:
    "The order has nothing left to pay, or more than this payment covers. Send the payment back from the merchant panel, then record it here. / " +
    "অর্ডারে কোনো টাকা বাকি নেই, অথবা বাকি টাকা এই পেমেন্টের চেয়ে বেশি। পেমেন্টটি মার্চেন্ট প্যানেল থেকে ফেরত পাঠান, তারপর এখানে রেকর্ড করুন।",
  already_sent:
    "The gateway already sent an earlier refund of this payment. Record that one first, on this page under “Refund sent, but not recorded”. Nothing was recorded now. / " +
    "গেটওয়ে এই পেমেন্টের আগের একটি রিফান্ড পাঠিয়েছে। আগে এই পেজে “রিফান্ড পাঠানো হয়েছে, কিন্তু রেকর্ড হয়নি” অংশে সেটি রেকর্ড করুন। এখন কিছু রেকর্ড করা হয়নি।",
  unclear:
    "It is not known whether an earlier refund of this payment was sent. Answer that first, on this page under “Was this refund sent?”. Nothing was recorded now. / " +
    "এই পেমেন্টের আগের একটি রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি। আগে এই পেজে “এই রিফান্ড কি পাঠানো হয়েছে?” অংশে উত্তর দিন। এখন কিছু রেকর্ড করা হয়নি।",
};

/**
 * POST /admin/unsettled-payments/:id/count (`payments.mark_paid`): count this online payment for
 * the order of the same cart, so its courier collects nothing. What is left over stays listed as
 * a refund to send. No gateway is called. 409 with the reason when it cannot be counted.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const result = await countForOrder(req.params.id!, actor);
  if (result === "counted") {
    res.json({ ok: true });
    return;
  }
  res.status(409).json({ type: "not_allowed", code: result, message: REFUSED[result] });
}
