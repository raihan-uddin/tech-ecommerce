import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  CustomerCredentialsError,
  requestCustomerEmailChange,
  type ChangeEmailBody,
} from "../../../../../lib/customer-credentials";

/**
 * POST /store/customers/me/email {current_password, new_email, locale?} (issue 789):
 * Verifies the current password, sends a single-use confirmation link to the new address, and
 * sends a security notice to the old address.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<ChangeEmailBody>,
  res: MedusaResponse,
) {
  try {
    res.json(
      await requestCustomerEmailChange(req.scope, req.auth_context.actor_id, req.validatedBody),
    );
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
