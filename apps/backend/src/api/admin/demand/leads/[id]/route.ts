import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { TICKET_STATUSES } from "../../../../../modules/demand/models/demand";
import { updateBuilderLeadWorkflow } from "../../../../../workflows/demand/admin-demand";
import { seesContacts } from "../../helpers";
import { presentLead } from "../route";

export const UpdateLeadBody = z
  .object({
    status: z.enum(TICKET_STATUSES).optional(),
    note: z.string().trim().max(2000).nullable().optional(), // staff note
  })
  .strict()
  .refine((b) => b.status !== undefined || b.note !== undefined, {
    message: "Send status and/or note",
  });

/**
 * POST /admin/demand/leads/:id {status?, note?} (`demand.edit`, issue 610). `note` is the staff
 * note; what the customer sent and the package never change. Audited (`demand.lead.update`) as
 * status and staff note only.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateLeadBody>>,
  res: MedusaResponse,
) {
  const { status, note } = req.validatedBody;
  const { result } = await updateBuilderLeadWorkflow(req.scope).run({
    input: { id: req.params.id!, status, staff_note: note, actor: auditActor(req) },
  });
  res.json({ lead: presentLead(result as Record<string, unknown>, seesContacts(req)) });
}
