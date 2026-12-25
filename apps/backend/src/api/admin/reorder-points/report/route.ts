import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { staffAccess } from "../../../../lib/rbac/guard";
import { readReorderReport } from "../../../../lib/reorder-points";

/**
 * GET /admin/reorder-points/report (`stock.view`, issue 316): the list the daily job
 * `reorder-report` stored, as { generated_at, count, items: [{variant_id, product_id,
 * product_title, variant_title, sku, location_id, available, reorder_at}] }. `generated_at` is
 * null until the job has run. Staff limited to a location get their own location's lines only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json(await readReorderReport(req.scope, staffAccess(req)));
}
