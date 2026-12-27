import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import {
  CustomerCredentialsError,
  startEmailRecovery,
  type RecoverEmailBody,
} from "../../../../../lib/customer-credentials";
import { hit } from "../../../../../lib/rate-limit";

/** Links one staff member may send in an hour. */
export const RECOVERIES_PER_HOUR = 5;
const NOT_SENT = "The link was not sent. Try again later. If it happens again, tell the developer.";

/**
 * POST /admin/customers/:id/email-recovery {new_email, called_number: true, proof, locale?}
 * (Owner only, issue 2000): for a customer who forgot the password of an account without an
 * email. Sends the email-change link to the address; the account gets the email only when the
 * customer opens that link and enters the number they sign in with; then "Forgot password" works. The answer never holds the link.
 * 200 `{ok: true}`; 404 no such account; 409 `has_email`, `no_password` (Google) or
 * `email_in_use`; 429 over five an hour, over three links a day to one address,
 * or after too many wrong numbers for the account that day; 503
 * `email_unavailable`. Audited as `customer.email_recovery_started` with the checks the Owner
 * made, never the address, before anything changes.
 */
export async function POST(req: MedusaRequest<RecoverEmailBody>, res: MedusaResponse) {
  const id = req.params.id!;
  const actor = auditActor(req);
  if ((await hit(`rl:email-recovery:staff:${actor.user_id}`, 3600)) > RECOVERIES_PER_HOUR) {
    res.status(429).json({
      type: "too_many_requests",
      message: `You can send ${RECOVERIES_PER_HOUR} of these links an hour. Try again later.`,
    });
    return;
  }
  try {
    const { proof } = req.validatedBody;
    await startEmailRecovery(req.scope, id, req.validatedBody, () =>
      recordAudit(req.scope, {
        actor,
        action: "customer.email_recovery_started",
        entity_type: "customer",
        entity_id: id,
        after: { checks: ["called_number", proof] },
      }),
    );
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError)) throw err;
    res.status(err.status).json({
      type: "not_allowed",
      code: err.code,
      message: err.code === "email_unavailable" ? NOT_SENT : err.message,
    });
    return;
  }
  res.json({ ok: true });
}
