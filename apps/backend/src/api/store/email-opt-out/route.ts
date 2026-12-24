import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { applyStopToken, type EmailOptOutBody } from "../../../lib/email-opt-out";

/**
 * POST /store/email-opt-out {token, action: "stop" | "start"} (issues 1738, 1718): the link in a
 * review or alert email. No sign-in; safe to repeat. 200 `{ok: true, topic}`: nothing about the
 * address, an account, or what was set before. Every token that does not work is the same 400
 * `invalid_token` (the page then names the other ways to stop). There is no GET, so opening a
 * link changes nothing.
 */
export async function POST(req: MedusaRequest<EmailOptOutBody>, res: MedusaResponse) {
  const { token, action } = req.validatedBody;
  const done = await applyStopToken(req.scope, token, action);
  if (!done) {
    res.status(400).json({
      type: "not_allowed",
      code: "invalid_token",
      message: "This link is not valid.",
    });
    return;
  }
  res.json({ ok: true, topic: done.topic });
}
