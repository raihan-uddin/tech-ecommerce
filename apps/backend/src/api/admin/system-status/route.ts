import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { emailOutbox } from "../../../lib/email/outbox";
import { privateFilesWaiting } from "../../../lib/private-files";

/**
 * GET /admin/system-status (`settings.view`): what staff should know about the shop's own
 * machinery. → `{ emails: { waiting, failed, failed_days }, private_files }`: emails that
 * still go out by themselves, those of the last `failed_days` days that never will, and private
 * files that wait for more than a day to be deleted. Counts only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const [emails, private_files] = await Promise.all([
    emailOutbox(req.scope),
    privateFilesWaiting(req.scope),
  ]);
  res.json({ emails, private_files });
}
