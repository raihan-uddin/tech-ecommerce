import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { staffAccess } from "../../../lib/rbac/guard";
import { OWNER_ROLE } from "../../../lib/rbac/matrix";
import { systemStatus } from "../../../lib/system-status";

/**
 * GET /admin/system-status (`settings.view`): what staff should know about the shop's own
 * machinery. → `SystemStatus` (lib/system-status.ts): each part `ok`, `down`, `not_configured` or
 * `unknown`, the last cache purge, `order_alerts` (false: no order alert address is set), `emails: { waiting, failed, failed_days }` and `private_files`
 * (waiting for more than a day to be deleted). States, times and counts only: no key, address or
 * error text. Only the Owner also gets `two_factor_key`: whether the server has the key that
 * two-factor sign-in needs (issue 2138), never the key or anything about it.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const status = await systemStatus(req.scope);
  res.json(
    staffAccess(req).role === OWNER_ROLE
      ? { ...status, two_factor_key: !!process.env.AUTH_MFA_ENCRYPTION_KEY }
      : status,
  );
}
