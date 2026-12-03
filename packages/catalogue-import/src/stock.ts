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
        (a.brand?.name ?? "").localeCompare(b.brand?.name ?? "", "en") ||
        (a.model_number ?? a.name).localeCompare(b.model_number ?? b.name, "en") ||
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
  problem:
    | "unknown_sku"
    | "not_published"
    | "negative"
    | "not_a_whole_number"
    | "duplicate_sku"
    | "wrong_location";
  value: string;
};

export type CountLevel = {
  sku: string;
  erp_id: number;
  location: string;
  /**
   * counted: load `quantity`. not_counted: load 0 (out of stock, Notify me, #629).
   * problem: a rejected row; recount before loading. The importer skips it (`quantity` is null).
   */
  status: "counted" | "not_counted" | "problem";
  quantity: number | null;
  /**
   * Discontinued by the maker and 0 after the count: the importer unpublishes it (lead, 3 Dec).
   * Never set for a `problem` row: its stock is unknown until the recount.
   */
  unpublish: boolean;
};

export type CountResult = {
  /** One level per published product. */
  levels: CountLevel[];
  issues: CountIssue[];
  notCounted: string[];
  /** SKUs with a rejected row: recount before loading. */
  recount: string[];
  /** Discontinued by the maker with 0 stock: unpublished at load. */
  unpublishDiscontinued: string[];
};

type Row = { line: number; sku: string; location: string; quantity: string };

/**
 * Validate a filled sheet against the catalogue. Rows never create products. Blank quantities
 * mean "not counted" and are ignored for duplicate detection; a SKU with two or more filled rows
 * is a problem (all its rows rejected). Rejected rows are never loaded as a silent 0.
 * The result depends only on the inputs, so re-running the same sheet changes nothing.
 */
export function validateCount(
  rows: Row[],
  products: MergedProduct[],
  location: string,
): CountResult {
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const issues: CountIssue[] = [];
  const filled = new Map<string, Row[]>();
  for (const r of rows) {
    const sku = r.sku.trim();
    const value = r.quantity.trim();
    if (!sku) continue;
    const p = bySku.get(sku);
    if (!p || !p.published) {
      issues.push({ line: r.line, sku, problem: p ? "not_published" : "unknown_sku", value });
      continue;
    }
    if (value === "") continue;
    filled.set(sku, [...(filled.get(sku) ?? []), { ...r, sku, quantity: value }]);
  }
  const counted = new Map<string, number>();
  const problems = new Set<string>();
  for (const [sku, list] of filled) {
    if (list.length > 1) {
      for (const r of list)
        issues.push({ line: r.line, sku, problem: "duplicate_sku", value: r.quantity });
      problems.add(sku);
      continue;
    }
    const r = list[0]!;
    const where = r.location.trim();
    if (where && where.toLowerCase() !== location.toLowerCase()) {
      issues.push({ line: r.line, sku, problem: "wrong_location", value: where });
      problems.add(sku);
    } else if (/^\d+$/.test(r.quantity)) {
      counted.set(sku, Number(r.quantity));
    } else {
      const problem = /^-\d+$/.test(r.quantity) ? "negative" : "not_a_whole_number";
      issues.push({ line: r.line, sku, problem, value: r.quantity });
      problems.add(sku);
    }
  }
  issues.sort((a, b) => a.line - b.line);
  const levels: CountLevel[] = products
    .filter((p) => p.published)
    .sort((a, b) => a.erp_id - b.erp_id)
    .map((p) => {
      const status = problems.has(p.sku)
        ? "problem"
        : counted.has(p.sku)
          ? "counted"
          : "not_counted";
      const quantity =
        status === "counted" ? counted.get(p.sku)! : status === "not_counted" ? 0 : null;
      const unpublish = !!p.metadata.manufacturer_discontinued && quantity === 0;
      return { sku: p.sku, erp_id: p.erp_id, location, status, quantity, unpublish };
    });
  return {
    levels,
    issues,
    notCounted: levels.filter((l) => l.status === "not_counted").map((l) => l.sku),
    recount: levels.filter((l) => l.status === "problem").map((l) => l.sku),
    unpublishDiscontinued: levels.filter((l) => l.unpublish).map((l) => l.sku),
  };
}

/** Counted vs ERP: products where the count differs from ERP stock by more than 20% (recount, #80). */
export function bigDifferences(
  result: CountResult,
  products: MergedProduct[],
): { sku: string; counted: number; erp: number }[] {
  const byId = new Map(products.map((p) => [p.erp_id, p]));
  return result.levels
    .filter((l) => l.status === "counted")
    .map((l) => ({
      sku: l.sku,
      counted: l.quantity!,
      erp: byId.get(l.erp_id)!.stock.erp_clamped,
    }))
    .filter((d) => Math.abs(d.counted - d.erp) > 0.2 * Math.max(d.counted, d.erp));
}
