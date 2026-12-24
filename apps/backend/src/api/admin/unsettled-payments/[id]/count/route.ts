import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { countForOrder, type CountResult } from "../../../../../lib/payments/unsettled-payments";
import { refuseUnlessStaff } from "../../staff-only";

const REFUSED: Record<Exclude<CountResult, "counted">, string> = {
  gone:
    "This payment is already settled. Reload the page. / " +
    "এই পেমেন্টের মীমাংসা আগেই হয়েছে। পেজটি রিলোড করুন।",
  no_order:
    "This payment has no open order to count it for. Refund it instead. / " +
    "এই পেমেন্ট ধরার মতো কোনো চালু অর্ডার নেই। টাকা রিফান্ড করুন।",
  sent_out:
    "A parcel of this order is already with the courier, who asks for the cash. Refund the online payment instead. / " +
    "এই অর্ডারের পার্সেল কুরিয়ারে চলে গেছে এবং কুরিয়ার নগদ টাকা নেবে। অনলাইন পেমেন্টটি রিফান্ড করুন।",
  does_not_fit:
    "The order has nothing left to pay, or more than this payment covers. Refund the online payment instead. / " +
    "অর্ডারে কোনো টাকা বাকি নেই, অথবা বাকি টাকা এই পেমেন্টের চেয়ে বেশি। অনলাইন পেমেন্টটি রিফান্ড করুন।",
  unclear:
    "An earlier refund of this payment is unclear. Answer that one first, on this page. / " +
    "এই পেমেন্টের আগের একটি রিফান্ড অস্পষ্ট। আগে এই পেজে সেটির উত্তর দিন।",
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
