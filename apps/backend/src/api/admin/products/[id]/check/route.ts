import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import type { FlagInput } from "../../../../../lib/product-checks";
import { flagProductCheckWorkflow } from "../../../../../workflows/product-check/product-check";

/**
 * POST /admin/products/:id/check (`catalogue.edit_content` or `catalogue.edit`; `draft: true`
 * needs `catalogue.edit`): flag a product for a data check. Body (see `FlagBody`): `reasons`
 * (product_unclear | unit_unclear | no_price | duplicate | other), `note` (at most 500 characters),
 * `draft` (also set the product to draft). Audited as `product.check.flag`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await flagProductCheckWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      input: req.validatedBody as FlagInput,
      actor: auditActor(req),
    },
  });
  res.json({ check: result.check });
}
