// Go-live stock count (#79 sheet, #629/#80 import). Blind count: the sheet never shows ERP stock.
import { checkCountRows, type CountIssue, type CountRow } from "@technova/clients/stock-count";
import type { MergedProduct } from "./merge.ts";

export type { CountIssue };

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

/**
 * Validate a filled sheet against the catalogue (row rules: `checkCountRows`, shared with the
 * admin upload, #318). Rows never create products. Blank quantities mean "not counted" and are
 * ignored for duplicate detection; a SKU with two or more filled rows is a problem (all its rows
 * rejected). Rejected rows are never loaded as a silent 0.
 * The result depends only on the inputs, so re-running the same sheet changes nothing.
 */
export function validateCount(
  rows: CountRow[],
  products: MergedProduct[],
  location: string,
): CountResult {
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const checked = checkCountRows(
    rows,
    (sku) => {
      const p = bySku.get(sku);
      return !p ? "unknown_sku" : p.published ? "ok" : "not_published";
    },
    [{ id: location, name: location }],
  );
  const { issues, problems } = checked;
  const counted = new Map(checked.counted.map((c) => [c.sku, c.quantity]));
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

/**
 * Counted vs ERP: products where the count differs from ERP stock by more than 20% (recount, #80).
 * A shared catalogue has no ERP stock (extract.ts `withoutCostAndStock`): nothing is compared.
 */
export function bigDifferences(
  result: CountResult,
  products: MergedProduct[],
): { sku: string; counted: number; erp: number }[] {
  const byId = new Map(products.map((p) => [p.erp_id, p]));
  return result.levels
    .flatMap((l) => {
      const erp = byId.get(l.erp_id)!.stock?.erp_clamped;
      return l.status === "counted" && erp !== undefined
        ? [{ sku: l.sku, counted: l.quantity!, erp }]
        : [];
    })
    .filter((d) => Math.abs(d.counted - d.erp) > 0.2 * Math.max(d.counted, d.erp));
}
