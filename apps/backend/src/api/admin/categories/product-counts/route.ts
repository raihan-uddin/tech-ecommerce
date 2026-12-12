import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { countProductsPerCategory } from "../../../../lib/category-counts";

/**
 * GET /admin/categories/product-counts (`catalogue.view`, issue 1160): how many products each
 * category holds, from the database. `own` is the category itself; `total` adds its
 * sub-categories (a product in several of them counts once). Every non-deleted product counts,
 * drafts included, because staff see them in the catalogue.
 * → { counts: { [category_id]: { own, total } } }
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: categories }, { data: products }] = await Promise.all([
    query.graph({
      entity: "product_category",
      fields: ["id", "parent_category_id"],
      pagination: { take: null as never },
    }),
    query.graph({
      entity: "product",
      fields: ["id", "categories.id"],
      pagination: { take: null as never },
    }),
  ]);
  res.json({
    counts: countProductsPerCategory(
      categories as { id: string; parent_category_id: string | null }[],
      products as { categories?: { id: string }[] }[],
    ),
  });
}
