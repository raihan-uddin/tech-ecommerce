import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../lib/audit/actor";
import { settleNote } from "../../../../../../lib/payments/staff-notes";
import { refuseUnlessStaff } from "../../../staff-only";

export const SettleNoteBody = z.object({ note: z.string().trim().min(3).max(500) }).strict();

/**
 * POST /admin/unsettled-payments/notes/:id/settle {note} (`payments.mark_paid`): staff dealt with
 * this entry of the list and say how. Only the note is kept, in the activity log.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SettleNoteBody>>,
  res: MedusaResponse,
) {
  const actor = auditActor(req);
  if (refuseUnlessStaff(actor, res)) return;
  if (await settleNote(req.params.id!, req.validatedBody.note, actor)) {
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
