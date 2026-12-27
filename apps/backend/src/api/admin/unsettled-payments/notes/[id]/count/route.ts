import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import { countNote, type CountNoteResult } from "../../../../../../lib/payments/staff-notes";
import { COUNT_REFUSED } from "../../../[id]/count/route";
import { refuseUnlessStaff } from "../../../staff-only";

const REFUSED: Record<Exclude<CountNoteResult, "counted">, string> = {
  ...COUNT_REFUSED,
  save_not_paid:
    "Not counted: the gateway does not confirm this payment for this order. Look it up in the merchant panel. / " +
    "পেমেন্ট হিসেবে ধরা হয়নি: গেটওয়ে এই অর্ডারের জন্য পেমেন্টটি নিশ্চিত করেনি। মার্চেন্ট প্যানেলে পেমেন্টটি খুঁজে দেখুন।",
  save_unclear:
    "Not counted: the gateway gave no clear answer, or the customer's cart is in use right now. Try again in a few minutes. / " +
    "পেমেন্ট হিসেবে ধরা হয়নি: গেটওয়ে স্পষ্ট উত্তর দেয়নি, অথবা গ্রাহকের কার্টটি এই মুহূর্তে ব্যবহার হচ্ছে। কয়েক মিনিট পর আবার চেষ্টা করুন।",
  save_not_for_order:
    "Not counted: this payment does not fit this order. The order is cancelled, was paid in another way, or has a different total. Ask the Owner about a refund. / " +
    "পেমেন্ট হিসেবে ধরা হয়নি: পেমেন্টটি এই অর্ডারের সাথে মেলে না। অর্ডারটি বাতিল হয়েছে, অন্যভাবে পেমেন্ট হয়েছে, অথবা মোট টাকা আলাদা। রিফান্ডের ব্যাপারে মালিকের সাথে কথা বলুন।",
  save_settled:
    "Not counted: a refund of this payment is recorded, or somebody has already closed this entry. The customer may already have the money back, so do not send it again. Check the merchant panel first. / " +
    "পেমেন্ট হিসেবে ধরা হয়নি: এই পেমেন্টের রিফান্ড রেকর্ড করা আছে, অথবা কেউ আগেই এই এন্ট্রি বন্ধ করেছেন। গ্রাহক হয়তো টাকা ফেরত পেয়ে গেছেন, তাই আবার টাকা পাঠাবেন না। আগে মার্চেন্ট প্যানেলে দেখুন।",
};

/**
 * POST /admin/unsettled-payments/notes/:id/count (`payments.mark_paid`): the payment of this entry
 * is for the order it names. The gateway is asked again (never for money), the payment is saved and
 * counted, so no cash is collected, and the entry is closed. 409 with the reason when it cannot be.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const result = await countNote(req.params.id!, actor);
  if (result === "counted") {
    res.json({ ok: true });
    return;
  }
  res.status(409).json({ type: "not_allowed", code: result, message: REFUSED[result] });
}
