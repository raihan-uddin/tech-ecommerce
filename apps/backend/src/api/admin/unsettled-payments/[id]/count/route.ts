import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { countAndAnnounce, type CountResult } from "../../../../../lib/payments/unsettled-payments";
import { SENT_NOT_RECORDED } from "../../../../../lib/payments/section-titles";
import { refuseUnlessStaff } from "../../staff-only";

export const COUNT_REFUSED: Record<Exclude<CountResult, "counted">, string> = {
  gone:
    "Nothing of this payment is left to count: it was already counted or refunded. Reload the page. / " +
    "এই পেমেন্টের আর কিছু বাকি নেই: আগেই অর্ডারে ধরা বা রিফান্ড করা হয়েছে। পেজটি রিলোড করুন।",
  no_order:
    "This payment has no open order to count it for. Send it back from the merchant panel, then record it here. / " +
    "এই পেমেন্ট ধরার মতো কোনো চালু অর্ডার নেই। মার্চেন্ট প্যানেল থেকে ফেরত পাঠান, তারপর এখানে রেকর্ড করুন।",
  sent_out:
    "This payment can no longer be counted for the order: a parcel is already booked, sent or handed over, and its money is to be collected in cash. Send the online payment back from the merchant panel, then record it here. If the parcel was delivered without collecting cash, send nothing back and tell the Owner. / " +
    "এই পেমেন্ট আর অর্ডারে ধরা যাবে না: অর্ডারের পার্সেল আগেই বুক করা, পাঠানো বা হস্তান্তর করা হয়েছে, আর এর টাকা ক্যাশে নেওয়ার কথা। অনলাইন পেমেন্টের টাকা মার্চেন্ট প্যানেল থেকে ফেরত পাঠান, তারপর এখানে রেকর্ড করুন। পার্সেল ক্যাশ ছাড়াই ডেলিভারি হয়ে থাকলে কিছু ফেরত পাঠাবেন না, মালিককে বলুন।",
  does_not_fit:
    "The order has nothing left to pay, or more than this payment covers. Send the payment back from the merchant panel, then record it here. / " +
    "অর্ডারে কোনো টাকা বাকি নেই, অথবা বাকি টাকা এই পেমেন্টের চেয়ে বেশি। পেমেন্টটি মার্চেন্ট প্যানেল থেকে ফেরত পাঠান, তারপর এখানে রেকর্ড করুন।",
  already_sent:
    `Nothing was recorded now. The gateway already sent an earlier refund of this payment. Do not send it again: record it first, on this page under “${SENT_NOT_RECORDED.en}”. / ` +
    `এখন কিছু রেকর্ড করা হয়নি। গেটওয়ে এই পেমেন্টের একটি রিফান্ড আগেই পাঠিয়েছে। সেটি আবার পাঠাবেন না: আগে এই পেজে “${SENT_NOT_RECORDED.bn}” অংশে রেকর্ড করুন।`,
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
  const result = await countAndAnnounce(req.params.id!, actor);
  if (result === "counted") {
    res.json({ ok: true });
    return;
  }
  res.status(409).json({ type: "not_allowed", code: result, message: COUNT_REFUSED[result] });
}
