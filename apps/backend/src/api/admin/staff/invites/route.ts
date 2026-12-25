import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import { locationScopeProblem } from "../../../../lib/rbac/location-scope";
import { LIMITED_INVITE_ROLES, OWNER_ROLE } from "../../../../lib/rbac/matrix";
import { inviteEmailReady } from "../../../../lib/staff/invite-email";
import { inviteLinkProblem } from "../../../../lib/staff/invite-link";
import { STAFF_INVITE_MODULE } from "../../../../modules/staff-invite";
import type StaffInviteModuleService from "../../../../modules/staff-invite/service";
import { STAFF_RBAC_MODULE } from "../../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../../modules/staff-rbac/service";
import { createStaffInviteWorkflow } from "../../../../workflows/staff/staff-invite";

export const CreateStaffInviteBody = z
  .object({
    email: z.string().trim().toLowerCase().max(254).email(),
    role: z.string().min(1).max(100),
    location_id: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

function refuse(res: MedusaResponse, status: 400 | 403, message: string) {
  res.status(status).json({ type: status === 403 ? "not_allowed" : "invalid_data", message });
}

/**
 * POST /admin/staff/invites {email, role, location_id?} (`staff.manage` or `staff.invite_limited`,
 * #286, #752). `staff.invite_limited` (Manager) may invite Sales / Showroom or Warehouse / Stock
 * only, and never outside their own location if scoped. Nobody is invited as Owner: invite with
 * another role, then the Owner changes it. Location-scoped roles require a valid shop stock
 * location. The role and location are kept on our side and given when the invite is accepted.
 * Audited. The answer has no token: the invite email carries it.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateStaffInviteBody>>,
  res: MedusaResponse,
) {
  const { email, role, location_id } = req.validatedBody;
  const access = staffAccess(req);
  if (role === OWNER_ROLE) {
    return refuse(res, 403, "Nobody can be invited as Owner. Invite, then change the role.");
  }
  if (!can(access, "staff.manage") && !LIMITED_INVITE_ROLES.includes(role)) {
    return refuse(
      res,
      403,
      "You can invite with the Sales / Showroom or Warehouse / Stock role only.",
    );
  }
  const [known] = await req.scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listRoles({ key: role }, { take: 1 });
  if (!known) return refuse(res, 400, `Unknown role: ${role}`);

  const problem = await locationScopeProblem(req.scope, access, role, location_id);
  if (problem) return refuse(res, problem.status, problem.message);

  const { result } = await createStaffInviteWorkflow(req.scope).run({
    input: { email, role, location_id: location_id ?? null, actor: auditActor(req) },
  });
  res.status(201).json({ invite: result });
}

/**
 * GET /admin/staff/invites (`staff.manage` or `staff.invite_limited`): the role each waiting
 * invite gives, `{ roles: { [invite_id]: role_key } }`, for the Roles & staff page (core
 * GET /admin/invites has no role: it is kept on our side, never in the invite's metadata).
 * `email_ready`: whether an invite goes out by email now, or staff have to copy its link.
 * `link_ids`: the invites whose link the caller may copy.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const rows = await req.scope
    .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
    .listStaffInviteRoles(
      { accepted_user_id: null },
      { select: ["invite_id", "role_key", "location_id"], take: 500 },
    );
  const access = staffAccess(req);
  const link_ids: string[] = [];
  for (const r of rows) {
    if (!(await inviteLinkProblem(req.scope, access, r))) link_ids.push(r.invite_id);
  }
  res.json({
    roles: Object.fromEntries(rows.map((r) => [r.invite_id, r.role_key])),
    email_ready: await inviteEmailReady(req.scope),
    link_ids,
  });
}
