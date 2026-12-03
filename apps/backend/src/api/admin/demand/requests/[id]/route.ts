import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { REQUEST_STATUSES } from "../../../../../modules/demand/models/demand";
import { updateProductRequestWorkflow } from "../../../../../workflows/demand/admin-demand";
import { seesContacts, withoutContacts } from "../../helpers";
import { REQUEST_FIELDS } from "../route";

export const UpdateRequestBody = z
  .object({
    status: z.enum(REQUEST_STATUSES).optional(),
    note: z.string().trim().max(2000).nullable().optional(), // staff call-back note
  })
  .strict()
  .refine((b) => b.status !== undefined || b.note !== undefined, {
    message: "Send status and/or note",
  });

/**
 * POST /admin/demand/requests/:id {status?, note?} (`demand.edit`, #322). `note` is the staff
 * call-back note (`staff_note`); the customer's own note is never changed. Audited.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateRequestBody>>,
  res: MedusaResponse,
) {
  const { status, note } = req.validatedBody;
  const { result } = await updateProductRequestWorkflow(req.scope).run({
    input: { id: req.params.id!, status, staff_note: note, actor: auditActor(req) },
  });
  const r = result as unknown as Record<string, unknown>;
  const request = Object.fromEntries(REQUEST_FIELDS.map((f) => [f, r[f] ?? null]));
  res.json({ request: seesContacts(req) ? request : withoutContacts(request) });
}
