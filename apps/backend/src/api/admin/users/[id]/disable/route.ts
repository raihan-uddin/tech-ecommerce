import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { queueAccessSync } from "../../../../../lib/staff/cf-access";
import { setStaffDisabledWorkflow } from "../../../../../workflows/staff/staff-access";

/**
 * POST /admin/users/:id/disable: switches a staff account off (offboarding, #290). The guard
 * refuses every admin request of a disabled account, so its sessions stop working at once.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const userId = req.params.id!;
  if (userId === req.auth_context.actor_id) {
    res
      .status(400)
      .json({ type: "invalid_data", message: "You cannot switch off your own account." });
    return;
  }
  const { result } = await setStaffDisabledWorkflow(req.scope).run({
    input: { user_id: userId, disabled: true, actor: auditActor(req) },
  });
  // Cloudflare Access follows: a switched-off account is taken out, a switched-on one let in.
  queueAccessSync(req.scope, auditActor(req));
  res.json({ user_id: userId, disabled: result.disabled });
}
