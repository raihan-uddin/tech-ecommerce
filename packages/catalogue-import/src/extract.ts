import { cleanName } from "./text.ts";

/** One active ERP product as read from MySQL (SELECT only). */
export type ErpRow = {
  id: number;
  item_id: number;
  model_name: string | null;
  code: string | null;
  erp_category: string | null;
  sell_price: string | number | null;
  purchase_price: string | number | null;
  warranty: string | number | null;
  image: string | null;
  stock: string | number | null;
  sold_120d: string | number | null;
};

export type SnapshotProduct = {
  erp_id: number;
  model_name_raw: string;
  model_name: string;
  code: string;
  code_is_placeholder: boolean;
  erp_category: string;
  /**
   * card: the ERP has no card/EMI price column, so it is always null here (owner to supply).
   * cost: absent in a shared catalogue (`withoutCostAndStock`).
   */
  prices: { cash: number | null; card: number | null; cost?: number | null };
  warranty: number | null;
  erp_image: string | null;
  /**
   * ERP opening stock is NOT trusted (HANDOFF §5): go-live stock comes from the physical count.
   * Absent in a shared catalogue (`withoutCostAndStock`).
   */
  stock?: { erp_raw: number | null; erp_clamped: number; trusted: false };
  sold_120d: number;
  flags: string[];
};

export type Snapshot = {
  extractedAt: string;
  source: {
    database: string;
    rowCount: number;
    rawExportRowCount: number | null;
    /** Set by `withoutCostAndStock`: no product here has a cost or a stock value. */
    withoutCostAndStock?: true;
  };
  crossCheck: { missingInRawExport: number[]; missingInErp: number[]; cashPriceDiffers: number[] };
  products: SnapshotProduct[];
};

/** Active, non-service products with stock (non-deleted inventory) and 120-day sales. */
export const ERP_QUERY = `
SELECT m.id, m.item_id, m.model_name, m.code, b.brand_name AS erp_category,
       m.sell_price, m.purchase_price, m.warranty, m.image,
       inv.stock, sales.sold_120d
  FROM prod_models m
  LEFT JOIN prod_brands b ON b.id = m.brand_id
  LEFT JOIN (SELECT model_id, SUM(stock_in - stock_out) AS stock
               FROM inventory WHERE IFNULL(is_deleted, 0) = 0 GROUP BY model_id) inv ON inv.model_id = m.id
  LEFT JOIN (SELECT d.model_id, SUM(d.qty) AS sold_120d
               FROM sell_order_details d JOIN sell_order s ON s.id = d.sell_order_id
              WHERE IFNULL(d.is_deleted, 0) = 0 AND s.date >= CURDATE() - INTERVAL 120 DAY
              GROUP BY d.model_id) sales ON sales.model_id = m.id
 WHERE m.status = 1 AND IFNULL(m.item_id, 0) NOT IN (?)
 ORDER BY m.id`;

/** Parameter for `NOT IN (?)`: never empty (`NOT IN ()` is a syntax error); -1 matches no item. */
export function excludeParam(itemIds: number[]): number[] {
  return itemIds.length > 0 ? itemIds : [-1];
}

const num = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined || String(v).trim() === "" || String(v).trim() === "NULL")
    return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A positive amount, or null when the ERP has none (0 or empty means "not set"). */
const amount = (v: string | number | null | undefined): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

export function toSnapshotProduct(row: ErpRow, placeholder: RegExp): SnapshotProduct {
  const raw = row.model_name ?? "";
  const code = (row.code ?? "").trim();
  const cash = amount(row.sell_price);
  const cost = amount(row.purchase_price);
  const stockRaw = num(row.stock);
  const flags: string[] = [];
  const codeIsPlaceholder = code === "" || placeholder.test(code);
  if (codeIsPlaceholder) flags.push("code_placeholder");
  else if (/\s/.test(code)) flags.push("code_suspect");
  if (cash === null) flags.push("missing_cash_price");
  else if (!Number.isInteger(cash)) flags.push("cash_price_has_decimals");
  if (cost === null) flags.push("missing_cost");
  if (stockRaw === null) flags.push("stock_no_erp_rows");
  else if (stockRaw <= 0) flags.push("stock_zero_or_negative");
  if (!cleanName(raw)) flags.push("missing_name");
  return {
    erp_id: row.id,
    model_name_raw: raw,
    model_name: cleanName(raw),
    code,
    code_is_placeholder: codeIsPlaceholder,
    erp_category: (row.erp_category ?? "").trim(),
    prices: { cash, card: null, cost },
    warranty: num(row.warranty),
    erp_image: row.image?.trim() || null,
    stock: {
      erp_raw: stockRaw,
      erp_clamped: Math.max(0, Math.round(stockRaw ?? 0)),
      trusted: false,
    },
    sold_120d: Math.round(num(row.sold_120d) ?? 0),
    flags,
  };
}

/** Flags that say something about the catalogue owner's cost or stock. */
const COST_STOCK_FLAGS = new Set(["missing_cost", "stock_no_erp_rows", "stock_zero_or_negative"]);

/**
 * The snapshot for a client that sells another client's catalogue (`catalogueFrom`; owner
 * decision, 12 Dec 2026): the catalogue owner's cost prices and stock are not passed on. Cost,
 * stock and the flags derived from them are removed before anything is merged or written. The
 * shop's staff enter their own costs, and its stock comes from its own go-live count.
 */
export function withoutCostAndStock(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    source: { ...snapshot.source, withoutCostAndStock: true },
    products: snapshot.products.map((product) => {
      const p = { ...product };
      delete p.stock;
      return {
        ...p,
        prices: { cash: p.prices.cash, card: p.prices.card },
        flags: p.flags.filter((f) => !COST_STOCK_FLAGS.has(f)),
      };
    }),
  };
}

/** Cross-check the MySQL rows against the raw TSV export (same ids, same cash price). */
export function crossCheck(products: SnapshotProduct[], rawRows: Record<string, string>[] | null) {
  if (!rawRows) return { missingInRawExport: [], missingInErp: [], cashPriceDiffers: [] };
  const raw = new Map(rawRows.map((r) => [Number(r.id), r]));
  const ids = new Set(products.map((p) => p.erp_id));
  return {
    missingInRawExport: products.filter((p) => !raw.has(p.erp_id)).map((p) => p.erp_id),
    missingInErp: [...raw.keys()].filter((id) => !ids.has(id)).sort((a, b) => a - b),
    cashPriceDiffers: products
      .filter((p) => raw.has(p.erp_id) && amount(raw.get(p.erp_id)!.sell_price) !== p.prices.cash)
      .map((p) => p.erp_id),
  };
}

export function buildSnapshot(
  rows: ErpRow[],
  opts: {
    database: string;
    placeholder: RegExp;
    rawRows: Record<string, string>[] | null;
    now: Date;
  },
): Snapshot {
  const products = rows
    .map((r) => toSnapshotProduct(r, opts.placeholder))
    .sort((a, b) => a.erp_id - b.erp_id);
  return {
    extractedAt: opts.now.toISOString(),
    source: {
      database: opts.database,
      rowCount: products.length,
      rawExportRowCount: opts.rawRows?.length ?? null,
    },
    crossCheck: crossCheck(products, opts.rawRows),
    products,
  };
}
