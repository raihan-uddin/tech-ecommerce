// Stock by location (issue 315): what GET /admin/stock-by-location returns, and the quantity box.
import type { Text } from "./i18n";

export type LocationQty = { stocked: number; reserved: number };
export type StockRow = {
  variant_id: string;
  product_id: string;
  product_title: string;
  variant_title: string | null;
  sku: string | null;
  /**
   * Set when a level of this row can be edited in place: one inventory item, one unit of it per
   * unit sold. null for a kit or a bundle (and for a variant without an item).
   */
  inventory_item_id: string | null;
  levels: Record<string, LocationQty>;
  available: number;
  /** The shop's stock state: what one order line can have, from one location (issue 1775). */
  status: "in" | "low" | "out";
  /** Reorder point over all locations (issue 316); null when none is set. */
  reorder_at: number | null;
  /** Reorder points of single locations, by location id. */
  reorder_at_by_location: Record<string, number>;
  /** Where a reorder point is reached: null = over all locations, else the location's id. */
  reorder_reached: (string | null)[];
};
export type StockByLocation = {
  /**
   * `sells`: the shop sells from this location; the stock of one it does not is not in `status`.
   * `editable`: this staff member may change stock at this location (the server decides).
   */
  locations: {
    id: string;
    name: string;
    skus_in_stock: number;
    sells: boolean;
    editable: boolean;
  }[];
  rows: StockRow[];
  count: number;
};

/** Said of a location with `sells: false`. */
export const NOT_SOLD: Text = { en: "Not sold in the shop", bn: "দোকানে বিক্রি হয় না" };

/** "1 product in stock", "2 products in stock" on a location's card. */
export const inStockText = (n: number): Text => ({
  en: `${n} ${n === 1 ? "product" : "products"} in stock`,
  bn: `${n}টি পণ্য স্টকে আছে`,
});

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

/**
 * What the transfer drawer holds. The id is sent along, so that the server moves a transfer it
 * already has only once.
 */
export type Transfer = { id: string; to: string; text: string; note: string };
export type TransferChange = Partial<Omit<Transfer, "id">>;

/**
 * An empty form with its own id: a closed drawer starts again with this, also after a lost answer.
 * The old values under a new id would move the units a second time.
 */
export const newTransfer = (): Transfer => ({
  id: crypto.randomUUID(),
  to: "",
  text: "",
  note: "",
});

/** Staff fill in a box. The id stays, so trying again after a lost answer is the same transfer. */
export const changeTransfer = (form: Transfer, change: TransferChange): Transfer => ({
  ...form,
  ...change,
  id: form.id,
});
