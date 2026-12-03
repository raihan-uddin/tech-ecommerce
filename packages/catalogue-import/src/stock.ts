// Go-live stock count (#79 sheet, #629/#80 import). Blind count: the sheet never shows ERP stock.
import type { MergedProduct } from "./merge.ts";

export type SheetRow = {
  sku: string;
  location: string;
  /** Left empty on the sheet; staff write the counted quantity. */
  quantity: string;
  category: string;
  brand: string;
  model: string;
  name: string;
};

/** Columns shared with the admin stock-count upload (#318): sku, location, quantity first. */
export const SHEET_COLUMNS: (keyof SheetRow)[] = [
  "sku",
  "location",
  "quantity",
  "category",
  "brand",
  "model",
  "name",
];

/**
 * One row per published product, grouped in category-tree order (shelf-friendly), then brand,
 * then model or name.
 */
export function countSheetRows(
  products: MergedProduct[],
  categoryOrder: string[],
  location: string,
): SheetRow[] {
  const rank = (handle: string) => {
    const i = categoryOrder.indexOf(handle);
    return i < 0 ? categoryOrder.length : i;
  };
  return products
    .filter((p) => p.published)
    .sort(
      (a, b) =>
        rank(a.category.handle) - rank(b.category.handle) ||
        Number(!a.brand) - Number(!b.brand) ||
        (a.brand?.name ?? "").localeCompare(b.brand?.name ?? "") ||
        (a.model_number ?? a.name).localeCompare(b.model_number ?? b.name) ||
        a.erp_id - b.erp_id,
    )
    .map((p) => ({
      sku: p.sku,
      location,
      quantity: "",
      category: p.category.path,
      brand: p.brand?.name ?? "",
      model: p.model_number ?? "",
      name: p.name,
    }));
}

export type CountIssue = {
  line: number;
  sku: string;
  problem: "unknown_sku" | "negative" | "not_a_whole_number" | "duplicate_sku" | "wrong_location";
  value: string;
};

export type CountResult = {
  /** Every published product: counted quantity, or 0 when not counted (out of stock, #629). */
  levels: { sku: string; erp_id: number; location: string; quantity: number; counted: boolean }[];
  issues: CountIssue[];
  notCounted: string[];
};

/**
 * Validate a filled sheet against the published catalogue. Valid rows are applied; invalid rows
 * are reported and never create products. Blank or missing rows mean "not counted" → 0 + report.
 * The result depends only on the inputs, so re-running the same sheet changes nothing.
 */
export function validateCount(
  rows: { line: number; sku: string; location: string; quantity: string }[],
  products: MergedProduct[],
  location: string,
): CountResult {
  const published = new Map(products.filter((p) => p.published).map((p) => [p.sku, p]));
  const counted = new Map<string, number>();
  const issues: CountIssue[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const sku = r.sku.trim();
    const value = r.quantity.trim();
    if (!sku) continue;
    if (!published.has(sku)) {
      issues.push({ line: r.line, sku, problem: "unknown_sku", value });
      continue;
    }
    if (seen.has(sku)) {
      issues.push({ line: r.line, sku, problem: "duplicate_sku", value });
      continue;
    }
    seen.add(sku);
    if (r.location.trim() && r.location.trim().toLowerCase() !== location.toLowerCase()) {
      issues.push({ line: r.line, sku, problem: "wrong_location", value: r.location.trim() });
      continue;
    }
    if (value === "") continue;
    const n = Number(value);
    if (!Number.isInteger(n))
      issues.push({ line: r.line, sku, problem: "not_a_whole_number", value });
    else if (n < 0) issues.push({ line: r.line, sku, problem: "negative", value });
    else counted.set(sku, n);
  }
  const levels = [...published.values()]
    .sort((a, b) => a.erp_id - b.erp_id)
    .map((p) => ({
      sku: p.sku,
      erp_id: p.erp_id,
      location,
      quantity: counted.get(p.sku) ?? 0,
      counted: counted.has(p.sku),
    }));
  return { levels, issues, notCounted: levels.filter((l) => !l.counted).map((l) => l.sku) };
}

/** Counted vs ERP: products where the count differs from ERP stock by more than 20% (recount, #80). */
export function bigDifferences(
  result: CountResult,
  products: MergedProduct[],
): { sku: string; counted: number; erp: number }[] {
  const byId = new Map(products.map((p) => [p.erp_id, p]));
  return result.levels
    .filter((l) => l.counted)
    .map((l) => ({ sku: l.sku, counted: l.quantity, erp: byId.get(l.erp_id)!.stock.erp_clamped }))
    .filter((d) => Math.abs(d.counted - d.erp) > 0.2 * Math.max(d.counted, d.erp));
}
