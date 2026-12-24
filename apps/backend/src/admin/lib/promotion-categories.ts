/** The attribute Medusa's "Product Category" condition is stored under. */
const CATEGORY_ATTRIBUTE = "items.product.categories.id";

export type CategoryNode = { id: string; name: string; parent_category_id: string | null };
export type PromotionRule = {
  id: string;
  attribute?: string;
  operator?: string;
  values?: { value?: string }[];
};
export type CategoryGap = {
  ruleId: string;
  /** The condition's values with the subcategories added. */
  values: string[];
  missing: CategoryNode[];
};

/**
 * The subcategories a promotion's "Product Category" conditions leave out (issue 2048). Medusa
 * compares only the category a product is placed in, never the one above it, so a condition on
 * "Cameras" does not see a product that is only in "Dome cameras". "Not In" is left alone: there the
 * subcategory's products do count, and adding it would take their discount away.
 */
export function categoryGaps(rules: PromotionRule[], categories: CategoryNode[]): CategoryGap[] {
  return rules
    .filter((r) => r.attribute === CATEGORY_ATTRIBUTE && r.operator !== "ne")
    .flatMap((rule) => {
      const values = (rule.values ?? []).flatMap((v) => (v.value ? [v.value] : []));
      const missing: CategoryNode[] = [];
      // `values` grows while it is walked: a subcategory's own subcategories follow.
      for (const id of values) {
        for (const c of categories) {
          if (c.parent_category_id !== id || values.includes(c.id)) continue;
          values.push(c.id);
          missing.push(c);
        }
      }
      return missing.length ? [{ ruleId: rule.id, values, missing }] : [];
    });
}
