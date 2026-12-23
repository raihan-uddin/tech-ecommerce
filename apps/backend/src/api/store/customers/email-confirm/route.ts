import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  confirmCustomerEmailChange,
  CustomerCredentialsError,
  type ConfirmEmailBody,
} from "../../../../lib/customer-credentials";

/**
 * POST /store/customers/email-confirm {token} (issue 789): consumes the single-use link token,
 * changes the customer's email, signs the customer out everywhere else and notifies the old
 * address. A sign-in is optional; the same customer's browser gets a fresh `token` back.
 */
export async function POST(req: AuthenticatedMedusaRequest<ConfirmEmailBody>, res: MedusaResponse) {
  try {
    res.json(
      await confirmCustomerEmailChange(req.scope, req.validatedBody.token, req.auth_context),
    );
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
