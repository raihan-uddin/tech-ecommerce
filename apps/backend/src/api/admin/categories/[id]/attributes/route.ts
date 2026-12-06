import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { FACET_DISPLAYS } from "../../../../../lib/category-facets";
import { updateCategoryFacetDisplayWorkflow } from "../../../../../workflows/attribute/update-category-facet-display";

export const UpdateCategoryFacetBody = z
  .object({
    attribute_id: z.string().min(1).max(100),
    display: z.enum(FACET_DISPLAYS),
  })
  .strict();

/**
 * POST /admin/categories/:id/attributes {attribute_id, display} (`catalogue.edit`, issue 969).
 * Sets how that category draws the attribute in the filter sidebar. Audited as
 * `category.attributes.update`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateCategoryFacetBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateCategoryFacetDisplayWorkflow(req.scope).run({
    input: {
      category_id: req.params.id!,
      attribute_id: req.validatedBody.attribute_id,
      display: req.validatedBody.display,
      actor: auditActor(req),
    },
  });
  res.json({ category_attribute: result });
}
