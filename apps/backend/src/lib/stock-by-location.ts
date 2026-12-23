import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type { StaffAccess } from "../modules/staff-rbac/service";
import { outsideOwnLocation } from "./rbac/guard";
import { inStockMin, productInStockMin, stockOf, type StockState } from "./stock-state";

/**
 * Stock by location (issue 315): one row per variant with tracked stock, one quantity per stock
 * location, and the stock state of lib/stock-state (the same rule as the shop and the products
 * overview: the product's own low-stock level, else the shop's).
 *
 * Staff limited to a location (issue 752) get that location only: its card, its column, and a
 * state worked out from its stock alone.
 *
 * Every tracked variant is read and filtered in memory, like the products overview: the state is
 * not a column, and the cards count over the whole catalogue. Only one page leaves the server.
 * No price or cost is read.
 */
export type LocationQty = { stocked: number; reserved: number };

export type StockRow = {
  variant_id: string;
  product_id: string;
  product_title: string;
  /** Only when the product has several tracked variants. */
  variant_title: string | null;
  sku: string | null;
  /**
   * The inventory item behind the quantities, when the variant has exactly one (a level of it
   * can then be edited in place). null for a kit or a variant without an item.
   */
  inventory_item_id: string | null;
  /** By location id; a location without a level for this variant is absent. */
  levels: Record<string, LocationQty>;
  /** Units that can be sold now (stocked − reserved) over the locations shown. */
  available: number;
  status: StockState;
};

export type StockLocationCard = { id: string; name: string; skus_in_stock: number };

type Level = {
  location_id: string;
  stocked_quantity?: unknown;
  reserved_quantity?: unknown;
};
export type StockVariant = {
  id: string;
  title?: string | null;
  sku?: string | null;
  product_id: string;
  product?: { title?: string | null; metadata?: Record<string, unknown> | null } | null;
  inventory_items?:
    | {
        inventory_item_id: string;
        required_quantity?: number | null;
        inventory?: { location_levels?: Level[] | null } | null;
      }[]
    | null;
};

/**
 * A variant as a row, for these locations only. A kit (several inventory items) has, per
 * location, as many units as its scarcest part allows.
 */
export function stockRow(v: StockVariant, locationIds: string[], shopMin: number): StockRow {
  const items = v.inventory_items ?? [];
  const levels: Record<string, LocationQty> = {};
  let available = 0;
  for (const id of locationIds) {
    const perItem = items.map((it) => {
      const level = (it.inventory?.location_levels ?? []).find((l) => l.location_id === id);
      if (!level) return null;
      const per = Math.max(1, it.required_quantity ?? 1);
      const stocked = Number(level.stocked_quantity ?? 0);
      const free = stocked - Number(level.reserved_quantity ?? 0);
      return { stocked: Math.floor(stocked / per), free: Math.max(0, Math.floor(free / per)) };
    });
    if (!perItem.length || perItem.some((q) => q === null)) continue;
    const stocked = Math.min(...perItem.map((q) => q!.stocked));
    const free = Math.min(...perItem.map((q) => q!.free));
    levels[id] = { stocked, reserved: Math.max(0, stocked - free) };
    available += free;
  }
  return {
    variant_id: v.id,
    product_id: v.product_id,
    product_title: v.product?.title ?? "",
    variant_title: v.title ?? null,
    sku: v.sku ?? null,
    inventory_item_id: items.length === 1 ? items[0]!.inventory_item_id : null,
    levels,
    available,
    status: stockOf(available, productInStockMin(v.product?.metadata) ?? shopMin).stock_state,
  };
}

export type StockQuery = { q: string; low: boolean; limit: number; offset: number };

/** Product name, variant name or SKU contains `q` (any case). An empty search matches all. */
function matches(row: StockRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [row.product_title, row.variant_title, row.sku].some((s) =>
    s?.toLowerCase().includes(needle),
  );
}

/** One page of the matrix. `low` keeps the rows that are low or out. */
export function queryStock<T extends StockRow>(rows: T[], query: StockQuery) {
  const matching = rows.filter((r) => matches(r, query.q) && (!query.low || r.status !== "in"));
  return {
    rows: matching.slice(query.offset, query.offset + query.limit),
    count: matching.length,
  };
}

/** The locations this staff member may see: their own when limited to one, else all. */
export function visibleLocations<T extends { id: string }>(access: StaffAccess, all: T[]): T[] {
  return all.filter((l) => !outsideOwnLocation(access, l.id));
}

/** The cards (by name) and every row (by product name, then SKU) for this staff member. */
export async function loadStockByLocation(
  container: MedusaContainer,
  access: StaffAccess,
): Promise<{ locations: StockLocationCard[]; rows: StockRow[] }> {
  const [all, shopMin, { data }] = await Promise.all([
    container
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({}, { select: ["id", "name"], order: { name: "ASC" } }),
    inStockMin(container),
    container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: [
        "id",
        "title",
        "sku",
        "product_id",
        "product.title",
        "product.metadata",
        "inventory_items.inventory_item_id",
        "inventory_items.required_quantity",
        "inventory_items.inventory.location_levels.location_id",
        "inventory_items.inventory.location_levels.stocked_quantity",
        "inventory_items.inventory.location_levels.reserved_quantity",
      ],
      filters: { manage_inventory: true },
    }),
  ]);
  const shown = visibleLocations(access, all);
  const ids = shown.map((l) => l.id);
  const by = (a: string | null, b: string | null) =>
    (a ?? "").localeCompare(b ?? "", "en", { sensitivity: "base" });
  const variants = data as StockVariant[];
  const perProduct = new Map<string, number>();
  for (const v of variants) perProduct.set(v.product_id, (perProduct.get(v.product_id) ?? 0) + 1);
  const rows = variants
    .map((v) => stockRow(v, ids, shopMin))
    // The variant's name only tells rows of one product apart ("Default" says nothing).
    .map((r) => (perProduct.get(r.product_id) === 1 ? { ...r, variant_title: null } : r))
    .sort((a, b) => by(a.product_title, b.product_title) || by(a.sku, b.sku));
  return {
    locations: shown.map((l) => ({
      id: l.id,
      name: l.name,
      skus_in_stock: rows.filter((r) => (r.levels[l.id]?.stocked ?? 0) > 0).length,
    })),
    rows,
  };
}
