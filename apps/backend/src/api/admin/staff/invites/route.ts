import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import {
  LIMITED_INVITE_ROLES,
  LOCATION_SCOPED_ROLES,
  OWNER_ROLE,
} from "../../../../lib/rbac/matrix";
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

  const scoped = LOCATION_SCOPED_ROLES.includes(role);
  if (scoped && !location_id) {
    return refuse(res, 400, "A location is required for this role.");
  }
  if (!scoped && location_id) {
    return refuse(
      res,
      400,
      "Location scope only applies to Sales / Showroom and Warehouse / Stock roles.",
    );
  }
  if (location_id) {
    if (!can(access, "staff.manage") && access.location_id && access.location_id !== location_id) {
      return refuse(res, 403, "You can only invite staff to your own location.");
    }
    const [loc] = await req.scope
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({ id: [location_id] }, { take: 1 });
    if (!loc) return refuse(res, 400, "Unknown location.");
  }

  const { result } = await createStaffInviteWorkflow(req.scope).run({
    input: { email, role, location_id: location_id ?? null, actor: auditActor(req) },
  });
  res.status(201).json({ invite: result });
}
