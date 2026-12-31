import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../lib/audit/actor";
import { deleteRoleWorkflow } from "../../../../workflows/staff/roles";

/**
 * DELETE /admin/roles/:key (`staff.manage`, #287): deletes one of the shop's own roles. Refused
 * for a default role, and while someone has the role or an invite with it is waiting.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const key = req.params.key!;
  await deleteRoleWorkflow(req.scope).run({ input: { key, actor: auditActor(req) } });
  res.json({ id: key, object: "role", deleted: true });
}
