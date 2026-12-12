import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  appendStaffNoteWorkflow,
  STAFF_NOTE_MAX,
} from "../../../../../workflows/orders/append-staff-note";

export const StaffNoteBody = z
  .object({ text: z.string().trim().min(1).max(STAFF_NOTE_MAX) })
  .strict();

/**
 * POST /admin/orders/:id/notes {text} (`orders.edit`): appends an internal staff note to
 * `metadata.staff_notes` with the staff member and time set on the server; audited `order.note`.
 */
export async function POST(req: MedusaRequest<z.infer<typeof StaffNoteBody>>, res: MedusaResponse) {
  const orderId = req.params.id!;
  const { result } = await req.scope
    .resolve(Modules.LOCKING)
    .execute(`order-notes:${orderId}`, () =>
      appendStaffNoteWorkflow(req.scope).run({
        input: { order_id: orderId, text: req.validatedBody.text, actor: auditActor(req) },
      }),
    );
  res.json({ order_id: result.order_id, staff_notes: result.staff_notes });
}
