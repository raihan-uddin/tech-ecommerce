import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loginMethods } from "../../../../../lib/google-customer";

/** GET /store/customers/me/logins (#920): how this customer can sign in, for Profile. */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.json({ logins: await loginMethods(req.scope, req.auth_context.actor_id) });
}
