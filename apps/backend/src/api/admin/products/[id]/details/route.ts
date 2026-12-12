import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateContent } from "../../../../../lib/page-content";
import { updateProductPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/**
 * POST /admin/products/:id/details (`catalogue.edit_content` or `catalogue.edit`; `warranty`
 * and `featured` need `catalogue.edit`; issue 297): the product facts the product page prints
 * from metadata: `model_number`, `mpn`, `warranty` (whole months), `features` (list of one-line
 * notes), `key_specs` (spec name -> value) and `needs_photo`; and `featured` (issue 1118: first
 * in the home page's "Featured" row). Only the keys sent change; "", [] or {} clears one. Audited as `product.details.update`; the answer is the audit entry's "after"
 * (`key_specs` as `spec_rows`, see lib/page-content).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateContent("product_details", req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateProductPageContentWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      action: "product.details.update",
      changes: check.value,
      actor: auditActor(req),
    },
  });
  res.json({ details: result.content });
}
