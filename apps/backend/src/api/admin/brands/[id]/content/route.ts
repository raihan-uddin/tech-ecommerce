import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateContent } from "../../../../../lib/page-content";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { updateBrandContentWorkflow } from "../../../../../workflows/brand/brand-content";

/**
 * POST /admin/brands/:id/content (`catalogue.edit`, or `catalogue.edit_content` with
 * `content.publish`; issue 164): the brand page's own text. `description` is the brand's
 * `{en, bn}` intro; `bottom_heading`, `bottom_text`, `faqs`, `seo_title`, `seo_description`,
 * their `_bn` twins and `og_image` go in the brand's `content`. Only the keys sent change; "" or
 * [] clears one. Checked with the storefront's own read rules, audited as
 * `brand.content.update`, and the storefront's brand list is refreshed.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateContent("brand_content", req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateBrandContentWorkflow(req.scope).run({
    input: { brand_id: req.params.id!, changes: check.value, actor: auditActor(req) },
  });
  // The storefront caches the brand list (and so each brand page's text) under `listing`.
  void revalidateStorefront(["listing"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  res.json({ content: result.content });
}
