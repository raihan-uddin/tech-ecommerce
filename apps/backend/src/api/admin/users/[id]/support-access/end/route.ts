import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import { queueAccessSync } from "../../../../../../lib/staff/cf-access";
import { endSupportAccessWorkflow } from "../../../../../../workflows/staff/support-access";

/** POST /admin/users/:id/support-access/end (`staff.manage`): ends support access now (issue 291). */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actor = auditActor(req);
  const userId = req.params.id!;
  await endSupportAccessWorkflow(req.scope).run({ input: { user_id: userId, by: "owner", actor } });
  queueAccessSync(req.scope, actor);
  res.json({ user_id: userId, disabled: true });
}
