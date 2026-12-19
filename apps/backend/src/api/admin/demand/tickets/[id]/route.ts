import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { TICKET_STATUSES } from "../../../../../modules/demand/models/demand";
import { updateContactTicketWorkflow } from "../../../../../workflows/demand/admin-demand";
import { seesContacts } from "../../helpers";
import { presentTicket } from "../route";

export const UpdateTicketBody = z
  .object({
    status: z.enum(TICKET_STATUSES).optional(),
    note: z.string().trim().max(2000).nullable().optional(), // staff note
  })
  .strict()
  .refine((b) => b.status !== undefined || b.note !== undefined, {
    message: "Send status and/or note",
  });

/**
 * POST /admin/demand/tickets/:id {status?, note?} (`demand.edit`, #851). `note` is the staff
 * note. The visitor's message is never changed. Audited as status and staff note only.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateTicketBody>>,
  res: MedusaResponse,
) {
  const { status, note } = req.validatedBody;
  const { result } = await updateContactTicketWorkflow(req.scope).run({
    input: { id: req.params.id!, status, staff_note: note, actor: auditActor(req) },
  });
  res.json({ ticket: presentTicket(result as Record<string, unknown>, seesContacts(req)) });
}
