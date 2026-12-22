import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateContent } from "../../../../../lib/page-content";
import { updateProductPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/**
 * POST /admin/products/:id/content (`catalogue.edit_content` or `catalogue.edit`, issue 303): the
 * shop's own notes on the product page, in metadata: `pros`, `cons`, `best_for`, `in_box` (lists
 * of one-line notes), `summary_bn`, `take_note` and `take_note_bn` (the shop note, issue 1501), `reviewed_by` and
 * `reviewed_at` (YYYY-MM-DD, not in the future), `compare_with` (handles of products that exist, at most 3)
 * and `spec_pdf` (an https link to a .pdf file); issue 907: `bought_with` (handles, at most 3)
 * and `video_url` (a YouTube link). Only the keys sent change; "" or [] clears one.
 * Checked with the storefront's own read rules, audited as `product.content.update`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateContent("product_content", req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateProductPageContentWorkflow(req.scope).run({
    input: {
      product_id: req.params.id!,
      action: "product.content.update",
      changes: check.value,
      actor: auditActor(req),
    },
  });
  res.json({ content: result.content });
}
