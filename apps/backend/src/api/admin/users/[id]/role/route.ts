import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { LIMITED_INVITE_ROLES, OWNER_ROLE } from "../../../../../lib/rbac/matrix";
import { STAFF_RBAC_MODULE } from "../../../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../../../modules/staff-rbac/service";
import { assignStaffRoleWorkflow } from "../../../../../workflows/staff/staff-access";

export const AssignRoleBody = z.object({ role: z.string().min(1) }).strict();

function refuse(res: MedusaResponse, status: 400 | 403, message: string) {
  res.status(status).json({ type: status === 403 ? "not_allowed" : "invalid_data", message });
}

/**
 * POST /admin/users/:id/role {role}: one role per user (#282). `staff.manage` assigns any role;
 * `staff.invite_limited` (Manager) only Sales / Warehouse, and only to users who have no role or
 * one of those. The last Owner cannot lose the Owner role.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof AssignRoleBody>>,
  res: MedusaResponse,
) {
  const userId = req.params.id!;
  const { role } = req.validatedBody;
  const rbac = req.scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const current = (await rbac.getAccess(userId)).role;

  if (!can(staffAccess(req), "staff.manage")) {
    const limited = (r: string | null) => r === null || LIMITED_INVITE_ROLES.includes(r);
    if (!LIMITED_INVITE_ROLES.includes(role) || !limited(current)) {
      return refuse(res, 403, "You can give only the Sales / Showroom or Warehouse / Stock role.");
    }
  }
  if (current === OWNER_ROLE && role !== OWNER_ROLE) {
    const [owner] = await rbac.listRoles({ key: OWNER_ROLE }, { relations: ["users"] });
    if ((owner?.users.length ?? 0) <= 1) {
      return refuse(res, 400, "The shop needs an Owner: give another user the Owner role first.");
    }
  }

  const { result } = await assignStaffRoleWorkflow(req.scope).run({
    input: { user_id: userId, role, actor: auditActor(req) },
  });
  res.json({ user_role: result });
}
