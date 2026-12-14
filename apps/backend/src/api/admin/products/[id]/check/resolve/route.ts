import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import { resolveCheck } from "../../../../../../lib/product-check-store";

/**
 * POST /admin/products/:id/check/resolve (`catalogue.edit_content` or `catalogue.edit`): mark the
 * open check as checked. 404 when there is none. Audited as `product.check.resolve`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.json({ check: await resolveCheck(req.scope, req.params.id!, auditActor(req)) });
}
