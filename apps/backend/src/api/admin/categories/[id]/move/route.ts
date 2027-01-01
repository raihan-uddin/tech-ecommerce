import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { updateProductCategoriesWorkflow } from "@medusajs/medusa/core-flows";
import { inNewPlace, placesUnder, type Place } from "../../../../../lib/category-move";
import { withCategoryLock } from "../../../../../lib/category-write";
import { revalidateCategory } from "../../../../../lib/storefront-revalidate";

const id = z.string().min(1).max(100);

export const MoveCategoryBody = z
  .object({
    /** The new parent, or null for the top level. */
    parent_category_id: id.nullable(),
    /** The place among the new parent's categories, from 0. Left out: the last one. */
    position: z.number().int().min(0).max(1000).optional(),
    expected: z
      .object({
        /** The parent the category has on the screen. */
        parent_category_id: id.nullable(),
        /** The new parent's categories in the order on the screen. */
        siblings: z.array(id).max(1000),
      })
      .strict(),
  })
  .strict();

export const TREE_CHANGED_MESSAGE =
  "The category tree changed while you were looking at it. Load it again and move the category again.";

/**
 * POST /admin/categories/:id/move (`catalogue.edit`, issue 391): puts a category in another place,
 * through Medusa's own category update, so the 301 redirects of a changed address, the events and
 * the search index follow as for any other change. `expected` is what the person saw: when somebody
 * moved one of these categories meanwhile the answer is 409 `category_tree_changed` and nothing is
 * written. A category cannot go under itself or one of its own sub-categories (400).
 * → { siblings: [id, …] }: the new parent's categories in their order now.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof MoveCategoryBody>>,
  res: MedusaResponse,
) {
  const categoryId = req.params.id!;
  const body = req.validatedBody;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const tree = async () =>
    (
      await query.graph({
        entity: "product_category",
        fields: ["id", "name", "handle", "parent_category_id", "rank"],
        pagination: { take: null as never },
      })
    ).data as Place[];

  await withCategoryLock(req.scope, async () => {
    const move = inNewPlace(await tree(), categoryId, body);
    if (move.kind === "missing") {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");
    }
    if (move.kind === "inside_itself") {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "A category cannot be placed under itself or one of its own sub-categories.",
      );
    }
    if (move.kind !== "ok") {
      res
        .status(409)
        .json({ type: "conflict", code: "category_tree_changed", message: TREE_CHANGED_MESSAGE });
      return;
    }
    if (move.update) {
      await updateProductCategoriesWorkflow(req.scope).run({
        input: { selector: { id: categoryId }, update: move.update },
      });
      void revalidateCategory(req.scope, { id: categoryId, handle: move.handle }, ["listing"]);
    }
    const { siblings } = placesUnder(await tree(), body.parent_category_id);
    res.json({ siblings });
  });
}
