import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../lib/audit/actor";
import { can, deny, staffAccess } from "../../../../../../lib/rbac/guard";
import {
  settleNote,
  UNCLEAR_OUTCOMES,
  type SettleResult,
} from "../../../../../../lib/payments/staff-notes";
import { refuseUnlessStaff } from "../../../staff-only";

export const SettleNoteBody = z
  .object({
    note: z.string().trim().min(3).max(500),
    outcome: z.enum(UNCLEAR_OUTCOMES).optional(),
    confirmed: z.boolean().optional(),
  })
  .strict();

const REFUSED: Record<Exclude<SettleResult, "settled" | "no_right" | object>, string> = {
  gone: "Somebody already closed this entry. Reload the page. / কেউ আগেই এটি তালিকা থেকে সরিয়েছেন। পেজটি রিলোড করুন।",
  no_outcome:
    "Nothing was saved: choose what you found or what you will do first. / " +
    "কিছু সেভ হয়নি: আগে বেছে নিন আপনি কী দেখেছেন বা কী করবেন।",
  became_order:
    "Nothing was saved: this payment has become an order in the meantime. Read the entry again. / " +
    "কিছু সেভ হয়নি: এর মধ্যে এই পেমেন্ট দিয়ে অর্ডার হয়ে গেছে। এন্ট্রিটি আবার পড়ুন।",
  is_paid:
    "Nothing was saved: the gateway says that this payment was made. Choose whether you will send the money back or place the order by hand. / " +
    "কিছু সেভ হয়নি: গেটওয়ে বলছে, এই পেমেন্টের টাকা এসেছে। টাকা ফেরত পাঠাবেন, না হাতে অর্ডার তৈরি করবেন, তা বেছে নিন।",
  not_freed:
    "Your choice was not saved. Do not send money back or place an order yet. Try again. / " +
    "আপনি যা বেছে নিয়েছেন তা সেভ হয়নি। এখনই টাকা ফেরত পাঠাবেন না বা অর্ডার তৈরি করবেন না। আবার চেষ্টা করুন।",
};

/**
 * POST /admin/unsettled-payments/notes/:id/settle {note} (`payments.mark_paid`; a payment the
 * shop could not save needs `refunds.create` too): staff dealt with this entry of the list and say
 * how. The note is kept in the activity log, and a payment that held a cart no longer does.
 *
 * A payment nobody could say anything about (issue 521) needs `refunds.create` too, and an `outcome`
 * unless it has become an order. `{ok: false, warning}`: nothing was saved, because the gateway gave
 * no clear answer (`no_answer`) or says that it was not paid (`says_not_paid`); the same request
 * with `confirmed: true` saves it. 409 with the reason when it cannot be closed like this.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SettleNoteBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const access = staffAccess(req);
  const mayRefund = can(access, "refunds.create");
  const { note, ...unclear } = req.validatedBody;
  const result = await settleNote(req.params.id!, note, actor, mayRefund, unclear);
  if (result === "no_right") {
    return deny(req, res, `Your role (${access.role}) does not allow this.`, ["refunds.create"]);
  }
  if (result === "settled") {
    res.json({ ok: true });
    return;
  }
  if (typeof result === "object") {
    res.json({ ok: false, ...result });
    return;
  }
  res.status(409).json({ type: "not_allowed", code: result, message: REFUSED[result] });
}
