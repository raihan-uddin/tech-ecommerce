import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../../lib/audit/actor";
import { resetStaffMfaWorkflow } from "../../../../../../workflows/staff/staff-access";

/**
 * POST /admin/users/:id/mfa/reset (`staff.manage`, which only the Owner has; issue 289): removes
 * someone's two-factor setup (lost phone, no recovery codes) and signs them out everywhere.
 * Audited as `user.mfa_reset`. One's own goes through the profile, which asks for a code.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const userId = req.params.id!;
  if (userId === req.auth_context.actor_id) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      'You cannot remove your own two-factor setup here. Use "Disable" in your profile.',
    );
  }
  await resetStaffMfaWorkflow(req.scope).run({
    input: { user_id: userId, actor: auditActor(req) },
  });
  res.json({ user_id: userId, mfa: false });
}
