import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateContent } from "../../../../../lib/page-content";
import { updateProductPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/**
 * POST /admin/products/:id/seo (`catalogue.edit_content` or `catalogue.edit`, issue 304): the
 * product's search and sharing overrides in metadata: `seo_title`, `seo_description`, their
 * `_bn` twins and `og_image`. Only the keys sent change; "" clears one. Checked with the
 * storefront's own read rules, audited as `product.seo.update`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateContent("product_seo", req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateProductPageContentWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      action: "product.seo.update",
      changes: check.value,
      actor: auditActor(req),
    },
  });
  res.json({ seo: result.content });
}
