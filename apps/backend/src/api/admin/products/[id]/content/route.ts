import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateContent } from "../../../../../lib/page-content";
import { productMediaProblem } from "../../../../../lib/product-media";
import { updateProductPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/**
 * POST /admin/products/:id/content (`catalogue.edit_content` or `catalogue.edit`, issue 303): the
 * shop's own notes on the product page, in metadata: `pros`, `cons`, `best_for`, `in_box` (lists
 * of one-line notes), `summary_bn`, `take_note` and `take_note_bn` (the shop note, issue 1501), `reviewed_by` and
 * `reviewed_at` (YYYY-MM-DD, not in the future), `compare_with` (handles of products that exist, at most 3)
 * and `spec_pdf` (an https link to a .pdf file); issue 907: `bought_with` (handles, at most 3)
 * and `video_url` (YouTube, Vimeo, or an `.mp4` in the media storage; issue 733: `view_360`, the
 * 360° view's photos from the media storage). Issue 303: `title_bn` and `description_bn` (the
 * name and description on the Bangla page), `content_status` (`unique` or `distributor_copy`) and
 * the warranty terms in words, `warranty_text` and `warranty_text_bn` (these two need
 * `catalogue.edit`: a promise to the customer). Only the keys sent change; "" or [] clears one.
 * Checked with the storefront's own read rules, audited as `product.content.update`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateContent("product_content", req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  // An uploaded video and the 360° photos: only from this shop's media storage (issue 733).
  const media = productMediaProblem(check.value, process.env.S3_FILE_URL);
  if (media) {
    res.status(400).json({ type: "invalid_data", message: media });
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
