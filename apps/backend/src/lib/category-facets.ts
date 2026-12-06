/**
 * Category facet config (#759): which spec attributes a category offers as filters, read from
 * the optional clients/<id>/import/category-facets.csv (columns `category,attribute,rank,display`).
 * The loader links them in `category_attribute`; GET /store/categories/:handle/facets serves them.
 */

export const FACET_DISPLAYS = ["checkbox", "range", "chip"] as const;

export type FacetDisplay = (typeof FACET_DISPLAYS)[number];

export type CategoryFacet = {
  category: string;
  attribute: string;
  rank: number;
  display: (typeof FACET_DISPLAYS)[number];
};

/**
 * Validates the CSV rows against the known category handles and attribute keys. Every problem is
 * collected and thrown at once, so a bad config stops the import before anything is written.
 */
export function parseCategoryFacets(
  rows: Record<string, string>[],
  known: { categories: Iterable<string>; attributes: Iterable<string> },
): CategoryFacet[] {
  const categories = new Set(known.categories);
  const attributes = new Set(known.attributes);
  const errors: string[] = [];
  const seen = new Set<string>();
  const facets = rows.map((r, i) => {
    const line = `category-facets.csv row ${i + 2}`;
    const category = (r.category ?? "").trim();
    const attribute = (r.attribute ?? "").trim();
    const rankText = (r.rank ?? "").trim();
    const rank = Number(rankText);
    const display = ((r.display ?? "").trim() || "checkbox") as CategoryFacet["display"];
    if (!categories.has(category)) errors.push(`${line}: unknown category "${category}"`);
    if (!attributes.has(attribute)) errors.push(`${line}: unknown attribute "${attribute}"`);
    if (!/^\d+$/.test(rankText)) errors.push(`${line}: rank must be a whole number`);
    if (!FACET_DISPLAYS.includes(display))
      errors.push(`${line}: display must be checkbox, range or chip`);
    const pair = `${category}/${attribute}`;
    if (seen.has(pair)) errors.push(`${line}: duplicate ${pair}`);
    seen.add(pair);
    return { category, attribute, rank, display };
  });
  if (errors.length) throw new Error(`Invalid category facets:\n  ${errors.join("\n  ")}`);
  return facets;
}
