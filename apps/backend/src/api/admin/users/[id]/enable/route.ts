import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { setStaffDisabledWorkflow } from "../../../../../workflows/staff/staff-access";

/** POST /admin/users/:id/enable: switches a staff account back on (e.g. Developer for support). */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const userId = req.params.id!;
  const { result } = await setStaffDisabledWorkflow(req.scope).run({
    input: { user_id: userId, disabled: false, actor: auditActor(req) },
  });
  res.json({ user_id: userId, disabled: result.disabled });
}
