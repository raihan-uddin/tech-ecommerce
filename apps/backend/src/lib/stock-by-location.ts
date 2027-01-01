import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type { StaffAccess } from "../modules/staff-rbac/service";
import { overviewStamp, OVERVIEW_MAX_AGE_MS } from "./products-overview";
import { can, outsideOwnLocation } from "./rbac/guard";
import {
  inStockMin,
  productInStockMin,
  sellableLocations,
  stockOf,
  totalQty,
  variantQty,
  type SellableLocations,
  type StockState,
} from "./stock-state";

/**
 * Stock by location (issue 315): one row per variant with tracked stock, one quantity per stock
 * location, and the variant's stock state in the shop (lib/stock-state, the one rule for "low" in
 * the admin, issue 1676): what a customer can put on one order line, from the location with the
 * most (issue 1775), against the product's own low-stock level, else the shop's. Another location
 * that is nearly empty does not make a row low; that location's own reorder point flags it
 * (lib/reorder-points.ts).
 *
 * Everyone with `stock.view` sees every location (issue 1615), as on Medusa's own inventory
 * pages: a branch can tell a customer that another branch has the item. Each location says
 * whether this staff member may change stock there (`editable`); staff limited to a location
 * (issue 752) may at their own only, and Medusa's stock route refuses the rest.
 *
 * Every tracked variant is read and filtered in memory, like the products overview: the state is
 * not a column, and the cards count over the whole catalogue. Only one page leaves the server.
 * The rows are the same for every staff member, so they are kept between requests while the
 * overview's fingerprint of the catalogue and stock tables is unchanged. No price or cost is read.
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
   * The inventory item behind the quantities, when a level of it can be edited in place: the
   * variant has exactly one item and one unit of it is one unit sold. null for a kit, for a
   * bundle of several units of one item (the quantity shown is not the one stored), and for a
   * variant without an item.
   */
  inventory_item_id: string | null;
  /** By location id; a location without a level for this variant is absent. */
  levels: Record<string, LocationQty>;
  /**
   * Units at all locations the shop sells from together: what an all-locations reorder point
   * compares. Not the sum of `levels`: a set's parts can lie at different locations, and after a
   * transfer they make whole ones.
   */
  available: number;
  /** The variant's stock state in the shop: what one order line can have (issue 1775). */
  status: StockState;
};

export type StockLocationCard = {
  id: string;
  name: string;
  skus_in_stock: number;
  /** The shop sells from here (issue 1761): only this stock makes a product in stock. */
  sells: boolean;
  /** This staff member may change stock here: `stock.edit`, and their own location if limited. */
  editable: boolean;
};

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
 * A variant as a row: a quantity at each of these locations, and the state from the ones the shop
 * sells from (`sellable`, lib/stock-state; null = every location). A kit (several inventory items) has, per
 * location, as many units as its scarcest part allows.
 */
export function stockRow(
  v: StockVariant,
  locationIds: string[],
  shopMin: number,
  sellable: SellableLocations,
): StockRow {
  const items = v.inventory_items ?? [];
  const levels: Record<string, LocationQty> = {};
  for (const id of locationIds) {
    const perItem = items.map((it) => {
      const level = (it.inventory?.location_levels ?? []).find((l) => l.location_id === id);
      if (!level) return null;
      const per = Math.max(1, it.required_quantity ?? 1);
      const stocked = Number(level.stocked_quantity ?? 0);
      const free = stocked - Number(level.reserved_quantity ?? 0);
      return { stocked: Math.floor(stocked / per), free: Math.floor(free / per) };
    });
    if (!perItem.length || perItem.some((q) => q === null)) continue;
    const stocked = Math.min(...perItem.map((q) => q!.stocked));
    // Below zero while a paid order waits for pieces that are missing (issue 1820): more is
    // reserved than there is, and staff must see it.
    const free = Math.min(...perItem.map((q) => q!.free));
    levels[id] = { stocked, reserved: Math.max(0, stocked - free) };
  }
  return {
    variant_id: v.id,
    product_id: v.product_id,
    product_title: v.product?.title ?? "",
    variant_title: v.title ?? null,
    sku: v.sku ?? null,
    inventory_item_id:
      items.length === 1 && (items[0]!.required_quantity ?? 1) === 1
        ? items[0]!.inventory_item_id
        : null,
    levels,
    available: totalQty(v, sellable),
    status: stockOf(variantQty(v, sellable), productInStockMin(v.product?.metadata) ?? shopMin)
      .stock_state,
  };
}

export type StockQuery = {
  q: string;
  /** Only this product's rows (issue 2335). */
  product_id?: string;
  /** Only these products' rows (Catalogue → Prices, issue 2319). */
  product_ids?: string[];
  low: boolean;
  limit: number;
  offset: number;
};

/** Product name, variant name or SKU contains `q` (any case). An empty search matches all. */
function matches(row: StockRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [row.product_title, row.variant_title, row.sku].some((s) =>
    s?.toLowerCase().includes(needle),
  );
}

/** One page of the matrix. `low` keeps the rows that are low, out, or at a reorder point. */
export function queryStock<T extends StockRow & { reorder_reached?: unknown[] }>(
  rows: T[],
  query: StockQuery,
) {
  const only = query.product_ids && new Set(query.product_ids);
  const matching = rows.filter(
    (r) =>
      (!query.product_id || r.product_id === query.product_id) &&
      (!only || only.has(r.product_id)) &&
      matches(r, query.q) &&
      (!query.low || r.status !== "in" || !!r.reorder_reached?.length),
  );
  return {
    rows: matching.slice(query.offset, query.offset + query.limit),
    count: matching.length,
  };
}

/** May this staff member change stock at this location? The stock route checks the same. */
export function mayEditAt(access: StaffAccess, locationId: string): boolean {
  return can(access, "stock.edit") && !outsideOwnLocation(access, locationId);
}

type Place = { id: string; name: string };
/** The rows, and the locations their `available` and `status` were counted from. */
type Stocked = { rows: StockRow[]; sellable: SellableLocations };

/** Every row (by product name, then SKU), with a quantity for each of these locations. */
async function loadRows(container: MedusaContainer, ids: string[]): Promise<Stocked> {
  const [shopMin, sellable, { data }] = await Promise.all([
    inStockMin(container),
    sellableLocations(container),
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
  const by = (a: string | null, b: string | null) =>
    (a ?? "").localeCompare(b ?? "", "en", { sensitivity: "base" });
  const variants = data as StockVariant[];
  const perProduct = new Map<string, number>();
  for (const v of variants) perProduct.set(v.product_id, (perProduct.get(v.product_id) ?? 0) + 1);
  const rows = variants
    .map((v) => stockRow(v, ids, shopMin, sellable))
    // The variant's name only tells rows of one product apart ("Default" says nothing).
    .map((r) => (perProduct.get(r.product_id) === 1 ? { ...r, variant_title: null } : r))
    .sort((a, b) => by(a.product_title, b.product_title) || by(a.sku, b.sku));
  return { rows, sellable };
}

/**
 * The last rows read, in this process (on globalThis so a dev reload keeps one copy). They are
 * reused while the overview's fingerprint (products, variants, links, stock levels, shop
 * settings, locations) and the set of locations are unchanged, and for ten minutes at most.
 */
const memo = ((
  globalThis as { __tnStockByLocation?: { key?: string; at: number } & Stocked }
).__tnStockByLocation ??= { at: 0, rows: [], sellable: null });

/** Reads under way, by key: a request never waits for a read of older stock. */
const loading = ((
  globalThis as { __tnStockByLocationLoading?: Map<string, Promise<Stocked>> }
).__tnStockByLocationLoading ??= new Map());

/** Drops the kept rows (tests). */
export function forgetStockByLocation(): void {
  memo.key = undefined;
  loading.clear();
}

/** The rows of this fingerprint, read once for concurrent requests, like the products overview. */
function readOnce(key: string, read: () => Promise<Stocked>): Promise<Stocked> {
  let pending = loading.get(key);
  if (!pending) {
    pending = read()
      .then((stock) => {
        Object.assign(memo, { key, at: Date.now(), ...stock });
        return stock;
      })
      .finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  return pending;
}

/**
 * The cards (by name) and every row (by product name, then SKU), with where this staff member
 * may change stock. `read` is replaced in tests.
 */
export async function loadStockByLocation(
  container: MedusaContainer,
  access: StaffAccess,
  read: (c: MedusaContainer, ids: string[]) => Promise<Stocked> = loadRows,
): Promise<{ locations: StockLocationCard[]; rows: StockRow[] }> {
  const [stamp, places] = await Promise.all([
    overviewStamp(container),
    container
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({}, { select: ["id", "name"], order: { name: "ASC" } }) as Promise<
      Place[]
    >,
  ]);
  const ids = places.map((l) => l.id);
  const key = stamp === null ? undefined : `${stamp}|${ids.join(",")}`;
  let stock: Stocked = memo;
  if (!key) stock = await read(container, ids);
  else if (memo.key !== key || Date.now() - memo.at >= OVERVIEW_MAX_AGE_MS) {
    stock = await readOnce(key, () => read(container, ids));
  }
  const { rows, sellable } = stock;
  return {
    locations: places.map((l) => ({
      id: l.id,
      name: l.name,
      skus_in_stock: rows.filter((r) => (r.levels[l.id]?.stocked ?? 0) > 0).length,
      sells: !sellable || sellable.has(l.id),
      editable: mayEditAt(access, l.id),
    })),
    rows,
  };
}
