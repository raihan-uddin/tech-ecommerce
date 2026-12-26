import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { recordAudit } from "../../../lib/audit/record";
import { stopByStaff } from "../../../lib/email-opt-out";
import { hit } from "../../../lib/rate-limit";

/** Addresses one staff member may stop in an hour. More looks like a misused sign-in. */
export const STAFF_STOPS_PER_HOUR = 30;

export const StopEmailsBody = z
  .object({
    email: z.string().trim().max(254).email(),
    topics: z
      .array(z.enum(["reviews", "alerts"]))
      .min(1)
      .max(2),
  })
  .strict();

/**
 * POST /admin/email-opt-outs {email, topics} (`customers.view` + `orders.create`, the key that
 * edits customers; issues 1738, 1718): records that someone asked the shop for no more review
 * requests or alert emails. 200 `{ok: true}`, the same when the address was stopped before or is
 * unknown to the shop. There is no list and no way back here: only the person can turn the emails
 * on again, in an account with that confirmed email. Audited (`email_opt_out.create`) with the
 * topic and the row's id, never the address or its hash. Over 30 requests in an hour by one staff
 * member: 429, and the owner gets one alert email for that hour.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof StopEmailsBody>>,
  res: MedusaResponse,
) {
  const { email, topics } = req.validatedBody;
  const actor = auditActor(req);
  const stops = await hit(`staff-email-stops:${actor.user_id}`, 3600);
  if (stops > STAFF_STOPS_PER_HOUR) {
    if (stops === STAFF_STOPS_PER_HOUR + 1) {
      // infra/scripts/log-alerts.sh emails this line. The staff id only, never an address.
      req.scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(
          `[audit] ALERT: more than ${STAFF_STOPS_PER_HOUR} email stops in an hour by staff=${actor.user_id}`,
        );
    }
    res.status(429).json({
      type: "too_many_requests",
      message: `You can stop emails for ${STAFF_STOPS_PER_HOUR} addresses an hour. Try again later.`,
    });
    return;
  }
  await stopByStaff(req.scope, email, topics, (id, topic) =>
    recordAudit(req.scope, {
      actor,
      action: "email_opt_out.create",
      entity_type: "email_opt_out",
      entity_id: id,
      after: { topic },
    }),
  );
  res.json({ ok: true });
}
