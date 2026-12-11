import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { FACET_DISPLAYS } from "../../../../../lib/category-facets";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { updateCategoryFacetDisplayWorkflow } from "../../../../../workflows/attribute/update-category-facet-display";

const id = z.string().min(1).max(100);

export const UpdateCategoryFacetBody = z.union([
  z
    .object({
      attribute_id: id,
      display: z.enum(FACET_DISPLAYS).optional(),
      is_facet: z.boolean().optional(),
    })
    .strict()
    .refine((b) => b.display !== undefined || b.is_facet !== undefined, {
      message: "Send display or is_facet",
    }),
  z.object({ order: z.array(id).min(1).max(200) }).strict(),
]);

/**
 * POST /admin/categories/:id/attributes (`catalogue.edit`; issues 969, 1078): the category's
 * filters. `{attribute_id, display?, is_facet?}` sets how one filter is drawn in the sidebar and
 * whether it is shown at all; `{order: [attribute_id, …]}` (every attribute of the category,
 * once) sets the order. Audited as `category.attributes.update`; the category page's cache is
 * dropped.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateCategoryFacetBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateCategoryFacetDisplayWorkflow(req.scope).run({
    input: { category_id: req.params.id!, ...req.validatedBody, actor: auditActor(req) },
  });
  void revalidateStorefront(
    [`category:${result.handle}`],
    req.scope.resolve(ContainerRegistrationKeys.LOGGER),
  );
  res.json(
    "order" in req.validatedBody
      ? { category_attributes: result.links }
      : { category_attribute: result.links[0] },
  );
}
