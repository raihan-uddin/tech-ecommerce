import "server-only";
import { toCardProduct, type CardProduct } from "./catalog/products.ts";
import { crossSellCategoryIds, pickCrossSell } from "./cross-sell.ts";
import { listCategories } from "./data/categories.ts";
import { getProductCategoryRefs, listCategoryProducts } from "./data/products.ts";

/** One listing page. Enough to fill three cards after out-of-stock and call-for-price rows. */
const POOL = 60;

/**
 * Products for the cart row: in-stock and priced, from the cart lines' categories or those
 * categories' parents, excluding what is already in the cart. At most three. Nothing when the
 * cart has no category, or nothing else in it qualifies.
 *
 * A parent id also asks the Store API, which includes that parent's children. A product is kept
 * only when one of its own categories is a cart line's category or that category's parent, so a
 * sibling category does not slip in.
 */
export async function loadCrossSell(productIds: readonly string[]): Promise<CardProduct[]> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return [];
  const [refs, categories] = await Promise.all([
    getProductCategoryRefs(ids),
    listCategories().catch((err) => {
      console.error("cross-sell category list failed", err);
      return [];
    }),
  ]);
  const parentOf = new Map(categories.map((c) => [c.id, c.parent_category_id]));
  const categoryIds = crossSellCategoryIds(
    refs.map((product) => ({
      categories: product.categories.map((category) => ({
        id: category.id,
        parentId: category.parent_category_id ?? parentOf.get(category.id) ?? null,
      })),
    })),
  );
  if (!categoryIds.length) return [];
  const allowed = new Set(categoryIds);
  const products = await listCategoryProducts(categoryIds, POOL);
  const cards = products
    .filter((product) => {
      const own = product.categories;
      return !own?.length || own.some((category) => allowed.has(category.id));
    })
    .map(toCardProduct);
  return pickCrossSell(cards, new Set(ids));
}
