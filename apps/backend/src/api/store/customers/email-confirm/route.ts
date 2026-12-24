import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  confirmCustomerEmailChange,
  CustomerCredentialsError,
  type ConfirmEmailBody,
} from "../../../../lib/customer-credentials";
import {
  completeEmailConfirmation,
  EmailConfirmationError,
} from "../../../../lib/email-confirmation";
import { joinGuestOrdersLater } from "../../../../lib/order-join";

/**
 * POST /store/customers/email-confirm {token}: the page both kinds of link open.
 * - An email-change link (issue 789): consumes the single-use token, changes the customer's
 *   email, signs the customer out everywhere else and notifies the old address. A sign-in is
 *   optional; the same customer's browser gets a fresh `token` back. `kind: "changed"`.
 * - A confirm-your-email link (issue 1588): marks the account's email confirmed.
 *   `kind: "confirmed"`, with `holder: true` when it was opened while signed in to that account.
 * Opened while signed in to the link's own account, either link also lets the orders that
 * customer placed without signing in join the account (issue 2112, lib/order-join.ts).
 * A token that is neither, used or expired: the same 400 `invalid_token`.
 */
export async function POST(req: AuthenticatedMedusaRequest<ConfirmEmailBody>, res: MedusaResponse) {
  const { token } = req.validatedBody;
  const actorId = req.auth_context?.actor_id;
  try {
    const changed = await confirmCustomerEmailChange(req.scope, token, req.auth_context);
    // A fresh token means the link's customer is the one signed in here.
    if (changed.token && actorId) joinGuestOrdersLater(req, res, actorId, "email_confirmed");
    res.json({ ...changed, kind: "changed" });
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    if (err.code === "invalid_token") {
      try {
        const { customerId, ...done } = await completeEmailConfirmation(req.scope, token, actorId);
        if (done.holder) joinGuestOrdersLater(req, res, customerId, "email_confirmed");
        res.json({ ...done, kind: "confirmed" });
        return;
      } catch (other) {
        // Not a confirmation link either: the email-change answer below.
        if (!(other instanceof EmailConfirmationError)) throw other;
      }
    }
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
