import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { unlockStaffLoginWorkflow } from "../../../../../workflows/staff/staff-access";

/**
 * POST /admin/users/:id/unlock (`staff.manage`): clears the account's sign-in lock and its
 * failed sign-in counts on every network (issue 288). Audited as `user.unlock`.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const userId = req.params.id!;
  await unlockStaffLoginWorkflow(req.scope).run({
    input: { user_id: userId, actor: auditActor(req) },
  });
  res.json({ user_id: userId, locked: null });
}
