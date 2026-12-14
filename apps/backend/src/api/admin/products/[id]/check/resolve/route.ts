import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import { resolveProductCheckWorkflow } from "../../../../../../workflows/product-check/product-check";

/**
 * POST /admin/products/:id/check/resolve (`catalogue.edit_content` or `catalogue.edit`): mark the
 * open check as checked. 404 when there is none. Audited as `product.check.resolve`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await resolveProductCheckWorkflow(req.scope).run({
    input: { product_id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ check: result.check });
}
