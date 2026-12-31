import { adminFetch } from "./admin-fetch.ts";

/**
 * Stock on the product screen (issue 2317): what it reads, and how the answers of two API routes
 * become one view per variant. The API decides the rest: who may change stock where (`editable`),
 * the stock state, the quantity's limits, "changed meanwhile" and the activity log.
 */

/** The variant fields this card needs from `GET /admin/products/:id`. */
export const STOCK_PRODUCT_FIELDS = [
  "id",
  "variants.id",
  "variants.sku",
  "variants.manage_inventory",
  "variants.inventory_items.inventory_item_id",
  "variants.inventory_items.required_quantity",
].join(",");

export type StockVariant = {
  id: string;
  sku: string | null;
  manage_inventory?: boolean | null;
  inventory_items?: { inventory_item_id: string; required_quantity?: number | null }[] | null;
};

/** `GET /admin/stock-by-location` (backend lib/stock-by-location.ts). */
export type StockState = "in" | "low" | "out";
export type StockLocation = { id: string; name: string; sells: boolean; editable: boolean };
export type LocationQty = { stocked: number; reserved: number };
export type StockRow = {
  variant_id: string;
  product_id: string;
  inventory_item_id: string | null;
  levels: Record<string, LocationQty>;
  available: number;
  status: StockState;
};
export type StockAnswer = {
  locations: StockLocation[];
  rows: StockRow[];
  count: number;
  offset: number;
  limit: number;
};

/**
 * - `untracked`: managed inventory is off, customers can order any number.
 * - `kit`: several stock items, or several units of one: read-only, its stock comes from its parts.
 * - `no_item`: counted, but without a stock item to put at a location.
 * - `item`: one stock item; its level at a location can be changed.
 */
export type VariantKind = "untracked" | "kit" | "no_item" | "item";

export type VariantStock = {
  id: string;
  sku: string | null;
  kind: VariantKind;
  /** The stock item, for `item` only. */
  itemId: string | null;
  /** Several stock items, or several units of one (also when not counted). */
  kit: boolean;
  /**
   * Counting can be switched on here: not counted and no stock item linked yet, so Medusa makes
   * a new one with no stock. A variant that already has items would count their stock at once.
   */
  canCountOn: boolean;
  levels: Record<string, LocationQty>;
  available: number;
  status: StockState;
  /**
   * The variant has its row in Stock by location. Every counted variant has one there, so a
   * counted variant without it means the search missed it: its stock is unknown, not zero.
   */
  found: boolean;
};

const isKit = (v: StockVariant) => {
  const items = v.inventory_items ?? [];
  return items.length > 1 || (items.length === 1 && (items[0]!.required_quantity ?? 1) !== 1);
};

export function kindOf(v: StockVariant): VariantKind {
  if (v.manage_inventory === false) return "untracked";
  if (!(v.inventory_items ?? []).length) return "no_item";
  return isKit(v) ? "kit" : "item";
}

/** One view per variant, from the product's variants and their rows of Stock by location. */
export function variantStock(variants: readonly StockVariant[], rows: readonly StockRow[]) {
  const byVariant = new Map(rows.map((r) => [r.variant_id, r]));
  return variants.map((v): VariantStock => {
    const kind = kindOf(v);
    const row = byVariant.get(v.id);
    return {
      id: v.id,
      sku: v.sku,
      kind,
      itemId: kind === "item" ? (v.inventory_items![0]!.inventory_item_id ?? null) : null,
      kit: isKit(v),
      canCountOn: kind === "untracked" && !(v.inventory_items ?? []).length,
      levels: kind === "untracked" ? {} : (row?.levels ?? {}),
      available: row?.available ?? 0,
      status: row?.status ?? "out",
      found: !!row,
    };
  });
}

const RANK: Record<StockState, number> = { out: 0, low: 1, in: 2 };

/**
 * The tile: units that can be sold over the counted variants, at how many locations the shop sells
 * from they lie, and the best state of a variant. null when no variant is counted.
 */
export function stockSummary(
  views: readonly VariantStock[],
  locations: readonly StockLocation[],
): { units: number; places: number; state: StockState; atNoLocation: boolean } | null {
  const counted = views.filter((v) => v.kind !== "untracked");
  if (!counted.length) return null;
  const selling = locations.filter((l) => l.sells).map((l) => l.id);
  const places = selling.filter((id) => counted.some((v) => (v.levels[id]?.stocked ?? 0) > 0));
  const state = counted
    .map((v) => v.status)
    .reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "out" as StockState);
  return {
    units: counted.reduce((n, v) => n + v.available, 0),
    places: places.length,
    state,
    // A kit's parts can lie at different locations: no whole set at one, yet some can be sold.
    atNoLocation: counted.every((v) => v.kind !== "kit" && Object.keys(v.levels).length === 0),
  };
}

/** Counted variants whose row was not found: their stock could not be read. */
export const unread = (views: readonly VariantStock[]) =>
  views.filter((v) => v.kind !== "untracked" && !v.found);

const PAGE = 100;
/** Pages of Stock by location read at most: a name that many other products contain. */
const MAX_PAGES = 10;

/**
 * This product's rows of Stock by location, found by its name: the route searches name or SKU and
 * has no product filter yet (#2335). A row it does not reach shows up in `unread`.
 */
export async function loadStock(
  productId: string,
  title: string,
): Promise<{ locations: StockLocation[]; rows: StockRow[] }> {
  const q = encodeURIComponent(stockSearch(title));
  const rows: StockRow[] = [];
  let locations: StockLocation[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await adminFetch<StockAnswer>(
      `/admin/stock-by-location?q=${q}&limit=${PAGE}&offset=${page * PAGE}`,
    );
    locations = answer.locations;
    rows.push(...answer.rows.filter((r) => r.product_id === productId));
    if ((page + 1) * PAGE >= answer.count) break;
  }
  return { locations, rows };
}

/** The search Stock by location takes (product name, variant name or SKU contains it). */
export function stockSearch(title: string): string {
  return title.slice(0, 100);
}

export const MAX_QUANTITY = 1_000_000;

/** A typed quantity as the API takes it: a whole number from 0 to 1,000,000, else null. */
export function parseQuantity(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  const n = Number(value);
  return n <= MAX_QUANTITY ? n : null;
}

/** The shop's state as the shared StockBadge names it. */
export const BADGE: Record<StockState, "in_stock" | "low_stock" | "out_of_stock"> = {
  in: "in_stock",
  low: "low_stock",
  out: "out_of_stock",
};
