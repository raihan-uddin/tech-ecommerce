import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../lib/audit/actor";
import { releaseCartOf } from "../../../../../../lib/cart-owner";
import { can, deny, staffAccess } from "../../../../../../lib/rbac/guard";
import { settleNote } from "../../../../../../lib/payments/staff-notes";
import { refuseUnlessStaff } from "../../../staff-only";

export const SettleNoteBody = z.object({ note: z.string().trim().min(3).max(500) }).strict();

/**
 * POST /admin/unsettled-payments/notes/:id/settle {note} (`payments.mark_paid`; a payment the
 * shop could not save needs `refunds.create` too): staff dealt with this entry of the list and say
 * how. The note is kept in the activity log, and a payment that held a cart no longer does.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SettleNoteBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  const access = staffAccess(req);
  const mayRefund = can(access, "refunds.create");
  const result = await settleNote(req.params.id!, req.validatedBody.note, actor, mayRefund);
  if (result === "no_right") {
    return deny(req, res, `Your role (${access.role}) does not allow this.`, ["refunds.create"]);
  }
  if (result === "settled") {
    await releaseCartOf(req.scope, { entryId: req.params.id! });
    res.json({ ok: true });
    return;
  }
  res.status(409).json({
    type: "not_allowed",
    code: "gone",
    message:
      "Somebody already closed this entry. Reload the page. / কেউ আগেই এটি তালিকা থেকে সরিয়েছেন। পেজটি রিলোড করুন।",
  });
}
