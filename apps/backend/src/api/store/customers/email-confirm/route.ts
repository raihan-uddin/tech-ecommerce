import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  confirmCustomerEmailChange,
  CustomerCredentialsError,
  type ConfirmEmailBody,
} from "../../../../lib/customer-credentials";

/**
 * POST /store/customers/email-confirm {token} (issue 789):
 * Consumes the single-use confirmation link token, updates the customer's email, and sends a
 * completion notice to the old address.
 */
export async function POST(req: MedusaRequest<ConfirmEmailBody>, res: MedusaResponse) {
  try {
    res.json(await confirmCustomerEmailChange(req.scope, req.validatedBody.token));
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
