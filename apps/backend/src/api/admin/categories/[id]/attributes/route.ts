import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { FACET_DISPLAYS } from "../../../../../lib/category-facets";
import { revalidateStorefront } from "../../../../../lib/settings/revalidate";
import { categoryAttributeLinkWorkflow } from "../../../../../workflows/attribute/category-attribute-link";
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
  // Issue 1125: offer one more spec attribute as a filter here, or stop offering one.
  z.object({ add: id }).strict(),
  z.object({ remove: id }).strict(),
]);

/**
 * POST /admin/categories/:id/attributes (`catalogue.edit`; issues 969, 1078): the category's
 * filters. `{attribute_id, display?, is_facet?}` sets how one filter is drawn in the sidebar and
 * whether it is shown at all; `{order: [attribute_id, …]}` (every attribute of the category,
 * once) sets the order. `{add: attribute_id}` puts a spec attribute at the end of the list
 * (shown; a slider for numbers), `{remove: attribute_id}` takes it off (issue 1125; product values
 * are kept, and a later catalogue import does not add it back). Audited as
 * `category.attributes.update`; the category page's cache is dropped.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateCategoryFacetBody>>,
  res: MedusaResponse,
) {
  const body = req.validatedBody;
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  if ("add" in body || "remove" in body) {
    const op = "add" in body ? "add" : "remove";
    const { result } = await categoryAttributeLinkWorkflow(req.scope).run({
      input: {
        category_id: req.params.id!,
        attribute_id: "add" in body ? body.add : body.remove,
        op,
        actor: auditActor(req),
      },
    });
    void revalidateStorefront([`category:${result.handle}`], logger);
    res.status(op === "add" ? 201 : 200).json({ category_attribute: result.link });
    return;
  }
  const { result } = await updateCategoryFacetDisplayWorkflow(req.scope).run({
    input: { category_id: req.params.id!, ...body, actor: auditActor(req) },
  });
  void revalidateStorefront([`category:${result.handle}`], logger);
  res.json(
    "order" in body
      ? { category_attributes: result.links }
      : { category_attribute: result.links[0] },
  );
}
