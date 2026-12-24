import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { emailOutbox } from "../../../lib/email/outbox";

/**
 * GET /admin/system-status (`settings.view`): what staff should know about the shop's own
 * machinery. → `{ emails: { waiting, failed, failed_days } }`: emails that still go out by
 * themselves, and those of the last `failed_days` days that never will. Counts only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.json({ emails: await emailOutbox(req.scope) });
}
