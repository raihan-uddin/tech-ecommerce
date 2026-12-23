// Stock by location (issue 315): what GET /admin/stock-by-location returns, and the quantity box.

export type LocationQty = { stocked: number; reserved: number };
export type StockRow = {
  variant_id: string;
  product_id: string;
  product_title: string;
  variant_title: string | null;
  sku: string | null;
  /** Set when a level of this row can be edited in place (one inventory item behind it). */
  inventory_item_id: string | null;
  levels: Record<string, LocationQty>;
  available: number;
  status: "in" | "low" | "out";
};
export type StockByLocation = {
  locations: { id: string; name: string; skus_in_stock: number }[];
  rows: StockRow[];
  count: number;
};

/** The quantity box: a whole number from 0 to 1,000,000, or null when it is not one. */
export function quantityText(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,7}$/.test(s)) return null;
  const n = Number(s);
  return n <= 1_000_000 ? n : null;
}

/** The transfer box (issue 317): a whole number from 1 to the units that can be moved, else null. */
export function transferQuantity(text: string, available: number): number | null {
  const n = quantityText(text);
  return n !== null && n >= 1 && n <= available ? n : null;
}
