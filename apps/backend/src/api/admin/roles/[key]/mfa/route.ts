import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { publicRole } from "../../../../../lib/rbac/public-role";
import { setRoleMfaWorkflow } from "../../../../../workflows/staff/roles";

export const RoleMfaBody = z.object({ required: z.boolean() }).strict();

/**
 * POST /admin/roles/:key/mfa {required} (`staff.manage`, which only the Owner has; issue 289):
 * whether everyone with this role must sign in with a code. It counts from their next request on:
 * the guard then lets them do nothing but set it up. Audited as `role.mfa_required`.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof RoleMfaBody>>,
  res: MedusaResponse,
) {
  const { auth_identity_id, mfa_challenge_completed_at } = req.auth_context;
  const { result } = await setRoleMfaWorkflow(req.scope).run({
    input: {
      key: req.params.key!,
      required: req.validatedBody.required,
      signed_in: { auth_identity_id, mfa_challenge_completed_at },
      actor: auditActor(req),
    },
  });
  res.json({ role: publicRole(result) });
}
