import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadFeedStatus } from "../../../../lib/seo-feeds";

/**
 * GET /admin/seo/feeds (`content.view`, issues 504 and 510).
 * Reads the storefront's `/feeds/status` (counts only). No Merchant Center or Meta call,
 * and nothing is written, so this is not audited.
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.json(await loadFeedStatus(process.env, fetch));
}
