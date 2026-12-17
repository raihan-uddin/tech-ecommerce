import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { locationScopeProblem } from "../../../../../lib/rbac/location-scope";
import { LIMITED_INVITE_ROLES, LOCATION_SCOPED_ROLES } from "../../../../../lib/rbac/matrix";
import { STAFF_RBAC_MODULE } from "../../../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../../../modules/staff-rbac/service";
import { assignStaffRoleWorkflow } from "../../../../../workflows/staff/staff-access";

export const AssignRoleBody = z
  .object({
    role: z.string().min(1),
    location_id: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .strict();

function refuse(res: MedusaResponse, status: 400 | 403, message: string) {
  res.status(status).json({ type: status === 403 ? "not_allowed" : "invalid_data", message });
}

/**
 * POST /admin/users/:id/role {role, location_id?}: one role per user (#282, #752). `staff.manage`
 * assigns any role; `staff.invite_limited` (Manager) only Sales / Warehouse, and only to users who
 * have no role or one of those, and never into or out of another location than their own.
 * Sales / Showroom and Warehouse / Stock may come with a location (kept from the user's
 * current one when the role stays one of them and none is sent), required of someone who is
 * limited to a location themselves; other roles have none. The last active Owner
 * cannot lose the Owner role.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof AssignRoleBody>>,
  res: MedusaResponse,
) {
  const userId = req.params.id!;
  const { role } = req.validatedBody;
  const rbac = req.scope.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const target = await rbac.getAccess(userId);
  const current = target.role;
  const actor = staffAccess(req);

  if (!can(staffAccess(req), "staff.manage")) {
    const limited = (r: string | null) => r === null || LIMITED_INVITE_ROLES.includes(r);
    if (!LIMITED_INVITE_ROLES.includes(role) || !limited(current)) {
      return refuse(res, 403, "You can give only the Sales / Showroom or Warehouse / Stock role.");
    }
  }
  // Someone limited to a location cannot change a person who belongs to another location.
  if (
    !can(actor, "staff.manage") &&
    actor.location_id &&
    target.location_id &&
    target.location_id !== actor.location_id
  ) {
    return refuse(res, 403, "This person belongs to another location.");
  }
  // `null` is the explicit "all locations" (the Owner only: someone limited to a location always
  // gives theirs, below). Left out, a Sales / Warehouse change keeps the location the user has.
  const sent = req.validatedBody.location_id;
  const location_id =
    sent === undefined
      ? LOCATION_SCOPED_ROLES.includes(role) && current && LOCATION_SCOPED_ROLES.includes(current)
        ? target.location_id
        : undefined
      : sent;
  // A role change from before locations stays open to the Owner without one (existing staff);
  // someone limited to a location always gives a location, so they never hand out wider access.
  const limitedToLocation = !can(actor, "staff.manage") && !!actor.location_id;
  const problem = await locationScopeProblem(
    req.scope,
    actor,
    role,
    location_id,
    limitedToLocation,
  );
  if (problem) return refuse(res, problem.status, problem.message);
  // The last active Owner keeps the role: checked inside the workflow, under the Owner lock.
  const { result } = await assignStaffRoleWorkflow(req.scope).run({
    input: { user_id: userId, role, location_id: location_id ?? null, actor: auditActor(req) },
  });
  res.json({ user_role: result });
}
