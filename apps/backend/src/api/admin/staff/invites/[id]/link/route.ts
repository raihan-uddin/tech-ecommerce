import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../../lib/audit/record";
import { staffAccess } from "../../../../../../lib/rbac/guard";
import { inviteLinkProblem } from "../../../../../../lib/staff/invite-link";
import { STAFF_INVITE_MODULE } from "../../../../../../modules/staff-invite";
import type StaffInviteModuleService from "../../../../../../modules/staff-invite/service";

/**
 * POST /admin/staff/invites/:id/link (`staff.manage` or `staff.invite_limited`, issue 2137): the
 * token of a waiting invite, for "Copy link" when no email goes out. Same rule as inviting
 * (`inviteLinkProblem`). In the activity log as `staff.invite_link`, without the token.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const [invite] = await req.scope
    .resolve(Modules.USER)
    .listInvites({ id: req.params.id! }, { take: 1 });
  if (!invite || invite.accepted || new Date(invite.expires_at) < new Date()) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "This invite is no longer waiting. Reload the page.",
    );
  }
  const [given] = await req.scope
    .resolve<StaffInviteModuleService>(STAFF_INVITE_MODULE)
    .listStaffInviteRoles({ invite_id: invite.id }, { take: 1 });
  const problem = await inviteLinkProblem(req.scope, staffAccess(req), given);
  if (problem) {
    res.status(problem.status).json({ type: "not_allowed", message: problem.message });
    return;
  }
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "staff.invite_link",
    entity_type: "invite",
    entity_id: invite.id,
    after: { email: invite.email },
  });
  res.set("Cache-Control", "no-store");
  res.json({ token: invite.token });
}
