export type CategoryNode = { id: string; parent_category_id: string | null };
export type CategoryCount = { own: number; total: number };

/**
 * Products per category (issue 1160). `own` = products placed directly in the category; `total` =
 * those plus the products of every sub-category, each product counted once even when it sits in
 * several sub-categories.
 */
export function countProductsPerCategory(
  categories: CategoryNode[],
  products: { categories?: ({ id: string } | null)[] | null }[],
): Record<string, CategoryCount> {
  const parent = new Map(categories.map((c) => [c.id, c.parent_category_id]));
  const own = new Map<string, number>();
  const sets = new Map<string, Set<number>>();
  products.forEach((p, i) => {
    const ids = new Set((p.categories ?? []).flatMap((c) => (c && parent.has(c.id) ? [c.id] : [])));
    for (const id of ids) {
      own.set(id, (own.get(id) ?? 0) + 1);
      // Walk up (guarded against a cycle) so each ancestor holds the product once.
      const seen = new Set<string>();
      for (let n: string | null | undefined = id; n && !seen.has(n); n = parent.get(n)) {
        seen.add(n);
        let set = sets.get(n);
        if (!set) sets.set(n, (set = new Set()));
        set.add(i);
      }
    }
  });
  return Object.fromEntries(
    categories.map((c) => [c.id, { own: own.get(c.id) ?? 0, total: sets.get(c.id)?.size ?? 0 }]),
  );
}
