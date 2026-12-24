import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { recordAudit } from "../../../lib/audit/record";
import { stopByStaff } from "../../../lib/email-opt-out";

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
 * topic and the row's id, never the address or its hash.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof StopEmailsBody>>,
  res: MedusaResponse,
) {
  const { email, topics } = req.validatedBody;
  await stopByStaff(req.scope, email, topics, (id, topic) =>
    recordAudit(req.scope, {
      actor: auditActor(req),
      action: "email_opt_out.create",
      entity_type: "email_opt_out",
      entity_id: id,
      after: { topic },
    }),
  );
  res.json({ ok: true });
}
