import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateDiscontinuedPayload } from "../../../../../lib/discontinued";
import { updateProductDiscontinuedWorkflow } from "../../../../../workflows/product/update-discontinued";

/**
 * POST /admin/products/:id/discontinued (`catalogue.edit`, issue 179): sets
 * `metadata.manufacturer_discontinued`, `metadata.successor_id`, and
 * `metadata.redirect_to_successor`. Refuses self-reference, unpublished/missing successor, or
 * redirect chains/loops. Audited as `product.discontinued.update`; triggers `product.updated`
 * revalidation (`product:<handle>`).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateDiscontinuedPayload(req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateProductDiscontinuedWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      changes: check.value,
      actor: auditActor(req),
    },
  });
  res.json({ discontinued: result.discontinued });
}
