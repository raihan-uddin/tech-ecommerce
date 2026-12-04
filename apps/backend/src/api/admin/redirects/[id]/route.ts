import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { deleteRedirectWorkflow } from "../../../../workflows/redirect/redirect-admin";

/** DELETE /admin/redirects/:id (`content.publish`). Audited. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await deleteRedirectWorkflow(req.scope).run({
    input: { id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ id: req.params.id, object: "redirect", deleted: true });
}
