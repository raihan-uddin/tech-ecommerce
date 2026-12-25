import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { stopByToken, undoStop, type EmailOptOutBody } from "../../../lib/email-opt-out";

/**
 * POST /store/email-opt-out {token, action} (issues 1738, 1718), no sign-in.
 * - `stop`, with the link's token: 200 `{ok: true, topic, undo}`, safe to repeat. The link can
 *   only stop. `undo` is there every time, also when the address had been stopped before.
 * - `undo`, with that token, for 15 minutes: 200 `{ok: true}`. It takes back that one stop only.
 * The answers say nothing about the address, an account, or what was set before. Every token that
 * does not work is the same 400 `invalid_token`. There is no GET: opening a link changes nothing.
 */
export async function POST(req: MedusaRequest<EmailOptOutBody>, res: MedusaResponse) {
  const { token, action } = req.validatedBody;
  const done =
    action === "undo"
      ? (await undoStop(req.scope, token)) && {}
      : await stopByToken(req.scope, token);
  if (!done) {
    res.status(400).json({
      type: "not_allowed",
      code: "invalid_token",
      message: "This link is not valid.",
    });
    return;
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ ok: true, ...done });
}
