import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { queueAccessSync } from "../../../../../lib/staff/cf-access";
import { setStaffDisabledWorkflow } from "../../../../../workflows/staff/staff-access";

/**
 * POST /admin/users/:id/enable: switches a staff account back on. Not a Developer account: that
 * one is on only while the Owner gives it support access (issue 291).
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const userId = req.params.id!;
  const { result } = await setStaffDisabledWorkflow(req.scope).run({
    input: { user_id: userId, disabled: false, actor: auditActor(req) },
  });
  // Cloudflare Access follows: a switched-off account is taken out, a switched-on one let in.
  queueAccessSync(req.scope, auditActor(req));
  res.json({ user_id: userId, disabled: result.disabled });
}
