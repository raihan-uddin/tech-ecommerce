import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { systemStatus } from "../../../lib/system-status";

/**
 * GET /admin/system-status (`settings.view`): what staff should know about the shop's own
 * machinery. → `SystemStatus` (lib/system-status.ts): each part `ok`, `down`, `not_configured` or
 * `unknown`, the last cache purge, `order_alerts` (false: no order alert address is set), `emails: { waiting, failed, failed_days }` and `private_files`
 * (waiting for more than a day to be deleted). States, times and counts only: no key, address or
 * error text.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.json(await systemStatus(req.scope));
}
