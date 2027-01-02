import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { STAFF_INVITE_MODULE } from "../../modules/staff-invite";
import type StaffInviteModuleService from "../../modules/staff-invite/service";
import { can, staffAccess } from "../rbac/guard";
import { inviteLinkProblem } from "./invite-link";

const EXPIRED = "This invite has expired. Send a new invite instead.";

/**
 * Core's `POST /admin/invites/:id/resend` and `DELETE /admin/invites/:id`: without `staff.manage`,
 * only for an invite the role may send (the same rule as inviting and "Copy link",
 * `inviteLinkProblem`). An invite made through core has no role kept and is refused. An expired
 * invite is not sent again: a new invite goes through /admin/staff/invites. An unknown invite is
 * left to core (404).
 */
export async function inviteWriteGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const access = staffAccess(req);
  if (can(access, "staff.manage")) return next();
  const [invite] = await req.scope
    .resolve(Modules.USER)
    .listInvites({ id: req.params.id! }, { take: 1 });
  if (!invite) return next();
  const [given] = await req.scope
    .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
    .listStaffInviteRoles({ invite_id: invite.id }, { take: 1 });
  const problem = await inviteLinkProblem(req.scope, access, given);
  if (problem) {
    res.status(403).json({ type: "not_allowed", message: problem.message });
    return;
  }
  if (req.method === "POST" && new Date(invite.expires_at) < new Date()) {
    res.status(403).json({ type: "not_allowed", message: EXPIRED });
    return;
  }
  next();
}
