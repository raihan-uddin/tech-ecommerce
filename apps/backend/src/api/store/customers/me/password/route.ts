import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  changeCustomerPassword,
  CustomerCredentialsError,
  type ChangePasswordBody,
} from "../../../../../lib/customer-credentials";
import { joinInBackground } from "../../../../../lib/order-join";

/**
 * POST /store/customers/me/password {current_password, new_password} (issue 789):
 * Changes the signed-in customer's password after checking the current password, revokes all
 * earlier sessions via `password_updated_at`, and returns a fresh JWT for the current session and
 * whether Google sign-in was removed (`google_removed`). Then orders placed without signing in may
 * join the account, as after "Disconnect Google" on Profile.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<ChangePasswordBody>,
  res: MedusaResponse,
) {
  try {
    const changed = await changeCustomerPassword(req.scope, req.auth_context, req.validatedBody);
    if (changed.google_removed) {
      joinInBackground(res, req.scope, req.auth_context.actor_id, "google_changed");
    }
    res.json({ ok: true, ...changed });
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
