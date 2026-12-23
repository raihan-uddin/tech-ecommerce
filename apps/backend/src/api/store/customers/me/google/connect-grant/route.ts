import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import {
  checkCurrentPassword,
  CustomerCredentialsError,
} from "../../../../../../lib/customer-credentials";
import { GRANT_SECONDS, makeConnectGrant } from "../../../../../../lib/google-connect-grant";
import { PASSWORD_MAX } from "../../../../../../modules/auth-phonepass/policy";

export const ConnectGrantBody = z
  .object({ current_password: z.string().min(1).max(PASSWORD_MAX) })
  .strict();

/**
 * POST /store/customers/me/google/connect-grant {current_password} (issue 1557): the first step
 * of "Connect Google". Checks the password and answers a grant for `GRANT_SECONDS`, which the
 * connect needs. 401 `wrong_password`; 409 `no_password` (an account without a password signs in
 * with Google already).
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { current_password } = req.validatedBody as z.infer<typeof ConnectGrantBody>;
  const customerId = req.auth_context.actor_id;
  try {
    await checkCurrentPassword(req.scope, customerId, current_password);
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
    return;
  }
  res.json({ grant: makeConnectGrant(req.scope, customerId), expires_in: GRANT_SECONDS });
}
