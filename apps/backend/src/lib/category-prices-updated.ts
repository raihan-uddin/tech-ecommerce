import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

type CategoryParentRow = { id: string; parent_category_id?: string | null };

/** All category IDs in the subtree rooted at `rootId` (the category itself plus every descendant). */
export function descendantCategoryIds(
  categories: readonly CategoryParentRow[],
  rootId: string,
): string[] {
  const ids = new Set<string>([rootId]);
  // Iterating a Set visits items added during the loop, walking every depth.
  for (const parent of ids) {
    for (const c of categories) {
      if (c.parent_category_id === parent) ids.add(c.id);
    }
  }
  return [...ids];
}

/** Maximum valid timestamp as an ISO string, or null when no valid timestamp is present. */
export function maxPriceUpdatedAt(
  timestamps: Iterable<string | Date | null | undefined>,
): string | null {
  let latest = -Infinity;
  for (const raw of timestamps) {
    if (!raw) continue;
    const ms = raw instanceof Date ? raw.getTime() : Date.parse(raw);
    if (Number.isFinite(ms) && ms > latest) latest = ms;
  }
  return latest > -Infinity ? new Date(latest).toISOString() : null;
}

/**
 * Latest real price `updated_at` across all published products' variants in `categoryId` and its
 * sub-categories (issue 976). Derived directly from Medusa's `price.updated_at` column (one source
 * of truth; never faked from render/cache time). Returns null when the category has no priced
 * published variants.
 */
export async function categoryPricesUpdatedAt(
  container: MedusaContainer,
  categoryId: string,
): Promise<string | null> {
  const allCats = (await container
    .resolve(Modules.PRODUCT)
    .listProductCategories(
      { is_active: true, is_internal: false },
      { select: ["id", "parent_category_id"], take: null },
    )) as CategoryParentRow[];
  const categoryIds = descendantCategoryIds(allCats, categoryId);

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: catRows } = await query.graph({
    entity: "product_category",
    fields: ["id", "products.id", "products.status"],
    filters: { id: categoryIds },
  });

  const productIds = [
    ...new Set(
      (catRows as { products?: { id: string; status?: string }[] }[]).flatMap((c) =>
        (c.products ?? []).filter((p) => p.status === "published").map((p) => p.id),
      ),
    ),
  ];
  if (!productIds.length) return null;

  const { data: variantRows } = await query.graph({
    entity: "product_variant",
    fields: ["id", "prices.updated_at"],
    filters: { product_id: productIds },
  });

  const timestamps = (
    variantRows as { prices?: { updated_at?: string | Date | null }[] }[]
  ).flatMap((v) => (v.prices ?? []).map((p) => p.updated_at));
  return maxPriceUpdatedAt(timestamps);
}
