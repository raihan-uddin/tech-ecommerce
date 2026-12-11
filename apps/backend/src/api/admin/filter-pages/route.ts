import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { listFilterPageViews, type FilterPageIntro } from "../../../lib/filter-pages";
import { validateContent } from "../../../lib/page-content";
import { createFilterPageWorkflow } from "../../../workflows/filter-page/filter-page-admin";
import type { CreateFilterPageBody } from "./validators";

/** The intro, checked with the shared `filter_page` rules; a refusal is a 400 with the reason. */
export function checkedIntro(intro: unknown): FilterPageIntro {
  const check = validateContent("filter_page", { intro });
  if (!check.ok) throw new MedusaError(MedusaError.Types.INVALID_DATA, check.error);
  return check.value.intro as FilterPageIntro;
}

/**
 * GET /admin/filter-pages?category_id= (`catalogue.view`; issues 311, 859): the indexable filter
 * landing pages, oldest first, each with its category, brand, site path and whether the shop
 * shows it now (`live`). With `category_id`, that category's pages only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const categoryId = req.query.category_id;
  if (categoryId !== undefined && (typeof categoryId !== "string" || !categoryId)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "category_id must be one id");
  }
  const filter_pages = await listFilterPageViews(
    req.scope,
    categoryId ? { category_id: categoryId } : {},
  );
  res.json({ filter_pages });
}

/**
 * POST /admin/filter-pages {category_id, brand_id, intro: {en, bn}} (`catalogue.edit`, or
 * `catalogue.edit_content` with `content.publish`): a new landing page at
 * `/{category path}/{brand handle}`. Refused (400) when the category already has a page for
 * that brand. Audited as `filter_page.create`; the storefront's list is dropped.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateFilterPageBody>>,
  res: MedusaResponse,
) {
  const { category_id, brand_id } = req.validatedBody;
  const intro = checkedIntro(req.validatedBody.intro);
  const { result } = await createFilterPageWorkflow(req.scope).run({
    input: { data: { category_id, brand_id, intro }, actor: auditActor(req) },
  });
  res.status(201).json({ filter_page: result });
}
