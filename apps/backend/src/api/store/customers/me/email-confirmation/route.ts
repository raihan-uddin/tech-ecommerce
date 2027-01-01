import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  emailConfirmation,
  EmailConfirmationError,
  sendEmailConfirmation,
  type RequestEmailConfirmationBody,
} from "../../../../../lib/email-confirmation";

/**
 * GET /store/customers/me/email-confirmation (issue 1588): the signed-in customer's own email
 * and whether it is confirmed, for the account page's prompt. `{ email, confirmed, holder }`;
 * `email` is null for an account without one. `holder`: confirmed while signed in to this account,
 * which adds orders placed without signing in (issue 2112).
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await emailConfirmation(req.scope, req.auth_context.actor_id));
}

/**
 * POST /store/customers/me/email-confirmation {locale?}: emails a single-use confirmation link
 * to the signed-in customer's own account email (the route takes no address). 200
 * `{ status: "sent" }`, or `{ status: "confirmed" }` when it already is (nothing is sent).
 * 409 `no_email`, 429 `recipient_limit`, 503 `email_unavailable`.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<RequestEmailConfirmationBody>,
  res: MedusaResponse,
) {
  try {
    res.json(
      await sendEmailConfirmation(
        req.scope,
        req.auth_context.actor_id,
        req.validatedBody.locale === "bn" ? "bn" : "en",
      ),
    );
  } catch (err) {
    if (!(err instanceof EmailConfirmationError)) throw err;
    if (err.status === 429) res.setHeader("Retry-After", "86400");
    res.status(err.status).json({
      type: err.status === 429 ? "too_many_requests" : "not_allowed",
      code: err.code,
      message: err.message,
    });
  }
}
