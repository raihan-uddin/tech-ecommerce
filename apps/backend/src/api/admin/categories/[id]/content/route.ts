import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { validateContent } from "../../../../../lib/page-content";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { indexNowCategory } from "../../../../../lib/storefront-revalidate";
import { updateCategoryPageContentWorkflow } from "../../../../../workflows/content/update-page-content";

/**
 * POST /admin/categories/:id/content (`catalogue.edit`, or `catalogue.edit_content` with
 * `content.publish`; issue 309): the category page's text. `description` is the category's own
 * English intro; the rest is metadata: `name_bn`, `icon`, `menu_group`, `featured`, `description_bn`, `note`, `note_bn`, `bottom_heading`,
 * `bottom_text`, `faqs`, `seo_title`, `seo_description`, their `_bn` twins and `og_image`.
 * Only the keys sent change; "" or [] clears one. Checked with the storefront's own read rules,
 * audited as `category.content.update`, the category page's cache is dropped and IndexNow told.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const check = validateContent("category_content", req.body);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateCategoryPageContentWorkflow(req.scope).run({
    input: { category_id: req.params.id!, changes: check.value, actor: auditActor(req) },
  });
  void revalidateStorefront(
    ["listing", `category:${result.handle}`],
    req.scope.resolve(ContainerRegistrationKeys.LOGGER),
  );
  void indexNowCategory(req.scope, req.params.id!);
  res.json({ content: result.content });
}
