import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getCheck, listChecks, loadTwins } from "../../../lib/product-check-store";

/**
 * GET /admin/product-checks (`catalogue.view`): staff-only data checks (never on the Store API).
 * - `?product_id=<id>` → `{ check, twins }`: the product's check (open or checked, or null) and its
 *   possible duplicates (`{ id, title, handle }`), for the product page banner;
 * - without it → `{ checks }`: every open check, newest first.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const productId = typeof req.query.product_id === "string" ? req.query.product_id : "";
  if (!productId) {
    res.json({ checks: await listChecks(req.scope) });
    return;
  }
  const [check, twins] = await Promise.all([getCheck(req.scope, productId), loadTwins(req.scope)]);
  res.json({ check, twins: twins.get(productId) ?? [] });
}
