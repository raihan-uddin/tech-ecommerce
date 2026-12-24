export type Category = {
  handle: string;
  parent: string | null;
  name: string;
  researchCategory: string | null;
};

export type CategoryConfig = {
  tree: Map<string, Category>;
  byResearch: Map<string, string>;
  erpMap: Map<string, { handle: string; refine: boolean }>;
  rules: { pattern: RegExp; handle: string; source: string }[];
};

export type CategoryResult = {
  handle: string;
  path: string;
  source: "research" | "rule" | "erp_map" | "override";
  rule?: string;
  is_leaf: boolean;
};

export class CategoryConfigError extends Error {
  override name = "CategoryConfigError";
}

export function loadCategoryConfig(
  treeRows: Record<string, string>[],
  mapRows: Record<string, string>[],
  ruleRows: Record<string, string>[],
): CategoryConfig {
  const tree = new Map<string, Category>();
  const byResearch = new Map<string, string>();
  for (const r of treeRows) {
    const handle = r.handle!.trim();
    // The same characters the admin takes (backend: src/lib/category-handle.ts).
    if (!/^[\p{L}\p{M}\p{N}_-]+$/u.test(handle)) {
      throw new CategoryConfigError(
        `"${handle}": use only letters, digits and dashes in a category handle`,
      );
    }
    if (tree.has(handle)) throw new CategoryConfigError(`Duplicate category handle: ${handle}`);
    const researchCategory = r.research_category?.trim() || null;
    tree.set(handle, {
      handle,
      parent: r.parent?.trim() || null,
      name: r.name_en!.trim(),
      researchCategory,
    });
    if (researchCategory) byResearch.set(researchCategory, handle);
  }
  for (const c of tree.values()) {
    if (c.parent && !tree.has(c.parent))
      throw new CategoryConfigError(`${c.handle}: unknown parent ${c.parent}`);
  }
  const known = (handle: string, where: string) => {
    if (!tree.has(handle))
      throw new CategoryConfigError(`${where}: unknown category handle "${handle}"`);
    return handle;
  };
  const erpMap = new Map<string, { handle: string; refine: boolean }>();
  for (const r of mapRows) {
    const erp = r.erp_category!.trim().toUpperCase();
    erpMap.set(erp, {
      handle: known(r.category_handle!.trim(), `category-map ${erp}`),
      refine: r.refine?.trim() === "yes",
    });
  }
  const rules = ruleRows.map((r, i) => ({
    pattern: new RegExp(r.pattern!, "i"),
    handle: known(r.category_handle!.trim(), `category-rules line ${i + 2}`),
    source: r.pattern!,
  }));
  return { tree, byResearch, erpMap, rules };
}

export function categoryPath(cfg: CategoryConfig, handle: string): string {
  const parts: string[] = [];
  for (let c = cfg.tree.get(handle); c; c = c.parent ? cfg.tree.get(c.parent) : undefined)
    parts.unshift(c.handle);
  return parts.join("/");
}

export function isLeaf(cfg: CategoryConfig, handle: string): boolean {
  for (const c of cfg.tree.values()) if (c.parent === handle) return false;
  return true;
}

/** ERP categories that have no row in the map (the import fails on any). */
export function unmappedErpCategories(
  cfg: CategoryConfig,
  erpCategories: Iterable<string>,
): string[] {
  return [...new Set([...erpCategories].map((c) => c.trim().toUpperCase()))]
    .filter((c) => !cfg.erpMap.has(c))
    .sort();
}

/**
 * Store category for one product. Precedence:
 * 1. research category when research confidence is high or medium;
 * 2. the first matching keyword rule, only for ERP categories marked `refine` (mixed bags);
 * 3. the ERP category's default from the map.
 */
export function resolveCategory(
  cfg: CategoryConfig,
  input: {
    erpCategory: string;
    text: string;
    researchCategory?: string | null;
    researchTrusted: boolean;
  },
): CategoryResult {
  const result = (
    handle: string,
    source: CategoryResult["source"],
    rule?: string,
  ): CategoryResult => ({
    handle,
    path: categoryPath(cfg, handle),
    source,
    ...(rule ? { rule } : {}),
    is_leaf: isLeaf(cfg, handle),
  });
  if (input.researchTrusted && input.researchCategory) {
    const handle = cfg.byResearch.get(input.researchCategory);
    if (handle) return result(handle, "research");
  }
  const erp = cfg.erpMap.get(input.erpCategory.trim().toUpperCase());
  if (!erp) throw new CategoryConfigError(`Unmapped ERP category: ${input.erpCategory}`);
  if (erp.refine) {
    const rule = cfg.rules.find((r) => r.pattern.test(input.text));
    if (rule) return result(rule.handle, "rule", rule.source);
  }
  return result(erp.handle, "erp_map");
}
