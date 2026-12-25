import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  emailPreferences,
  setEmailPreference,
  type EmailPreferenceBody,
} from "../../../../../lib/email-opt-out";

/**
 * GET /store/customers/me/email-preferences (issue 1738): which emails the signed-in customer's
 * confirmed address receives: `{confirmed: true, topics: {reviews, alerts}}`. `{confirmed: false}`
 * and nothing else while the email is not confirmed (it may be someone else's).
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await emailPreferences(req.scope, req.auth_context.actor_id));
}

/**
 * POST /store/customers/me/email-preferences {topic, receive}: turns one topic off or on, and
 * answers as GET. 409 `email_not_confirmed` while the email is not confirmed.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<EmailPreferenceBody>,
  res: MedusaResponse,
) {
  const result = await setEmailPreference(req.scope, req.auth_context.actor_id, req.validatedBody);
  if (!result.confirmed) {
    res.status(409).json({
      type: "not_allowed",
      code: "email_not_confirmed",
      message: "Confirm your email address first.",
    });
    return;
  }
  res.json(result);
}
