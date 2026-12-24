import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { publicRole } from "../../../../../lib/rbac/public-role";
import { resetRoleWorkflow } from "../../../../../workflows/staff/roles";

/**
 * POST /admin/roles/:key/reset (`staff.manage`, #287): puts a default role's names and permissions
 * back to the matrix (packages/permissions). Refused for the shop's own roles.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await resetRoleWorkflow(req.scope).run({
    input: { key: req.params.key!, actor: auditActor(req) },
  });
  res.json({ role: publicRole(result) });
}
