import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  confirmCustomerEmailChange,
  CustomerCredentialsError,
  type ConfirmEmailBody,
} from "../../../../lib/customer-credentials";
import { joinInBackground } from "../../../../lib/order-join";
import {
  completeEmailConfirmation,
  EmailConfirmationError,
} from "../../../../lib/email-confirmation";

/**
 * POST /store/customers/email-confirm {token, phone?}: the pages these email links open.
 * - An email-change link (issue 789): consumes the single-use token, changes the customer's
 *   email, signs the customer out everywhere else and notifies the old address. A sign-in is
 *   optional; the same customer's browser gets a fresh `token` back. `kind: "changed"`.
 *   A link that staff started (issue 2000; its token begins with "s.") also needs `phone`, the
 *   number the customer signs in with. After five wrong numbers the link stops working.
 * - A confirm-your-email link (issue 1588): marks the account's email confirmed.
 *   `kind: "confirmed"`, with `holder: true` when it was opened while signed in to that account.
 * Opened while signed in to the link's own account, either link is the holder's confirmation
 * that the join of orders placed without signing in asks for (issue 2112, lib/order-join.ts).
 * A token that is neither, used or expired, or a wrong number: the same 400 `invalid_token`.
 */
export async function POST(req: AuthenticatedMedusaRequest<ConfirmEmailBody>, res: MedusaResponse) {
  const { token, phone } = req.validatedBody;
  const actorId = req.auth_context?.actor_id;
  try {
    const changed = await confirmCustomerEmailChange(req.scope, token, req.auth_context, phone);
    // The fresh token comes only when the link is the signed-in customer's own.
    if (changed.token && actorId) joinInBackground(res, req.scope, actorId, "email_confirmed");
    res.json({ ...changed, kind: "changed" });
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    if (err.code === "invalid_token") {
      try {
        const { ok, holder } = await completeEmailConfirmation(req.scope, token, actorId);
        if (holder && actorId) joinInBackground(res, req.scope, actorId, "email_confirmed");
        res.json({ ok, holder, kind: "confirmed" });
        return;
      } catch (other) {
        // Not a confirmation link either: the email-change answer below.
        if (!(other instanceof EmailConfirmationError)) throw other;
      }
    }
    res.status(err.status).json({ type: "not_allowed", code: err.code, message: err.message });
  }
}
