import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { publicWaitingCount } from "../../../../../lib/waiting-count";

/**
 * GET /store/demand/waiting/:product_id (issue 817): `{count}`, the number of people waiting for
 * the product to come back, or null while the shop does not show it or fewer people than its
 * minimum wait. A number only: no addresses, no alert ids. The storefront caches it with the
 * product page (`product:<handle>`), and the backend revalidates that tag when the count changes.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = String(req.params.product_id ?? "").slice(0, 100);
  res.json({ count: id ? await publicWaitingCount(req.scope, id) : null });
}
