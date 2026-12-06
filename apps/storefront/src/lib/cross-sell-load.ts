import "server-only";
import { toCardProduct, type CardProduct } from "./catalog/products.ts";
import { crossSellCategoryIds, pickCrossSell } from "./cross-sell.ts";
import { listCategories } from "./data/categories.ts";
import { listCategoryProducts, type ProductCategoryRef } from "./data/products.ts";

/** Products read per category. Enough to fill three cards after the unsellable ones. */
const POOL = 60;

/**
 * Products for the cart row: in-stock, priced and indexable, from the cart lines' categories or
 * those categories' parents, excluding what is already in the cart. At most three. Nothing when
 * the cart has no category, or nothing else in it qualifies.
 *
 * One cached query per category (issue 912), so nothing here reruns on a quantity change. A
 * parent id also returns that parent's children: a product is kept only when one of its own
 * categories is a cart line's category or that category's parent, so a sibling category does
 * not slip in.
 */
export async function loadCrossSell(
  lines: readonly (readonly ProductCategoryRef[])[],
  inCart: readonly string[],
): Promise<CardProduct[]> {
  if (!lines.some((categories) => categories.length)) return [];
  const categories = await listCategories().catch((err) => {
    console.error("cross-sell category list failed", err);
    return [];
  });
  const parentOf = new Map(categories.map((c) => [c.id, c.parent_category_id]));
  const categoryIds = crossSellCategoryIds(
    lines.map((line) => ({
      categories: line.map((category) => ({
        id: category.id,
        parentId: category.parent_category_id ?? parentOf.get(category.id) ?? null,
      })),
    })),
  );
  const allowed = new Set(categoryIds);
  const pools = await Promise.all(categoryIds.map((id) => listCategoryProducts(id, POOL)));
  return pickCrossSell(
    pools.map((pool) =>
      pool
        .filter((product) => {
          const own = product.categories;
          return !own?.length || own.some((category) => allowed.has(category.id));
        })
        .map(toCardProduct),
    ),
    new Set(inCart),
  );
}
