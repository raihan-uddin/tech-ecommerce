import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { handlesNotOfBrand } from "../../../../../lib/brand-best-sellers";
import { ExpectedUpdatedAt, writeBrand } from "../../../../../lib/brand-stale-write";
import { validateContent } from "../../../../../lib/page-content";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { updateBrandContentWorkflow } from "../../../../../workflows/brand/brand-content";

/**
 * POST /admin/brands/:id/content (`catalogue.edit`, or `catalogue.edit_content` with
 * `content.publish`; issue 164): the brand page's own text. `description` is the brand's
 * `{en, bn}` intro; `bottom_heading`, `bottom_text`, `faqs`, `seo_title`, `seo_description`,
 * their `_bn` twins and `og_image` go in the brand's `content`. Only the keys sent change; "" or
 * [] clears one. Checked with the storefront's own read rules, audited as
 * `brand.content.update`, and the storefront's brand list is refreshed. A `best_sellers` pick
 * may hold only this brand's products (issue 165): other handles are refused, named in the 400.
 * With `expected_updated_at`, 409 `brand_changed` when somebody changed the brand since (issue 394).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { expected_updated_at, ...changes } = (req.body ?? {}) as Record<string, unknown>;
  const expected = ExpectedUpdatedAt.safeParse(expected_updated_at);
  if (!expected.success) {
    res.status(400).json({
      type: "invalid_data",
      message: "expected_updated_at must be the brand's updated_at as read.",
    });
    return;
  }
  const check = validateContent("brand_content", changes);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  // The pick shows as "Recommended {brand} products": only this brand's products (#165 review).
  const pick = check.value.best_sellers;
  if (Array.isArray(pick) && pick.length) {
    const bad = await handlesNotOfBrand(req.scope, req.params.id!, pick as string[]);
    if (bad.length) {
      const list = bad.join(", ");
      res.status(400).json({
        type: "invalid_data",
        message: `best_sellers: not products of this brand: ${list} / এগুলো এই ব্র্যান্ডের পণ্য নয়: ${list}`,
      });
      return;
    }
  }
  const saved = await writeBrand(req, res, expected.data, () =>
    updateBrandContentWorkflow(req.scope).run({
      input: { brand_id: req.params.id!, changes: check.value, actor: auditActor(req) },
    }),
  );
  if (!saved) return;
  const { result } = saved;
  // The storefront caches the brand list (and so each brand page's text) under `listing`.
  void revalidateStorefront(
    { tags: ["listing"], paths: [`/brand/${result.handle}`] },
    req.scope.resolve(ContainerRegistrationKeys.LOGGER),
  );
  res.json({ content: result.content, updated_at: result.updated_at });
}
