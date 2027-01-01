import { adminFetch } from "./admin-fetch.ts";
import type { ApiState } from "./api-state.ts";
import { productPath } from "./product.ts";

/**
 * Stock on the product screen (issue 2317): what it reads, and how the answers of two API routes
 * become one view per variant. The API decides the rest: who may change stock where (`editable`),
 * the stock state, the quantity's limits, "changed meanwhile" and the activity log.
 */

/** The variant fields this card needs from `GET /admin/products/:id`. */
export const STOCK_PRODUCT_FIELDS = [
  "id",
  "variants.id",
  "variants.title",
  "variants.sku",
  "variants.allow_backorder",
  "variants.manage_inventory",
  "variants.inventory_items.inventory_item_id",
  "variants.inventory_items.required_quantity",
].join(",");

export type StockVariant = {
  id: string;
  title?: string | null;
  sku: string | null;
  manage_inventory?: boolean | null;
  allow_backorder?: boolean | null;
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
  status: StockState;
};
export type StockAnswer = {
  locations: StockLocation[];
  rows: StockRow[];
  count: number;
  offset: number;
  limit: number;
  /** The product's state in the shop, over all its variants. */
  product_status: StockState;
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
  title: string | null;
  sku: string | null;
  /** Customers can order more than there are. */
  backorder: boolean;
  kind: VariantKind;
  /** The stock item, for `item` only. */
  itemId: string | null;
  /** All its stock items: a kit's parts, and the one of a variant that is not counted now. */
  itemIds: string[];
  /** Several stock items, or several units of one (also when not counted). */
  kit: boolean;
  /**
   * Counting can be switched on here: not counted, and no kit linked. A linked stock item stays;
   * without one the API links the items it was counted with before (a kit's parts too), else makes
   * a new one with no stock.
   */
  canCountOn: boolean;
  levels: Record<string, LocationQty>;
  /** Units that can be sold, over the locations the shop sells from. */
  available: number;
  status: StockState;
  /**
   * The variant has its row in Stock by location. Every counted variant has one there, so a
   * counted variant without it has an unknown stock, not zero.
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

/**
 * Units that can be sold (as the API's productStockByLocation, issue 2329): what is free at each
 * location the shop sells from. A location that owes more than it has takes nothing away from the
 * others, and a kit's parts at two locations make no kit.
 */
const sellable = (levels: Record<string, LocationQty>, locations: readonly StockLocation[]) =>
  locations
    .filter((l) => l.sells)
    .reduce((n, { id }) => {
      const level = levels[id];
      return level ? n + Math.max(0, level.stocked - level.reserved) : n;
    }, 0);

/** One view per variant, from the product's variants and their rows of Stock by location. */
export function variantStock(
  variants: readonly StockVariant[],
  rows: readonly StockRow[],
  locations: readonly StockLocation[],
) {
  const byVariant = new Map(rows.map((r) => [r.variant_id, r]));
  return variants.map((v): VariantStock => {
    const kind = kindOf(v);
    const row = byVariant.get(v.id);
    const levels = kind === "untracked" ? {} : (row?.levels ?? {});
    return {
      id: v.id,
      title: v.title ?? null,
      sku: v.sku,
      backorder: !!v.allow_backorder,
      kind,
      itemId: kind === "item" ? (v.inventory_items![0]!.inventory_item_id ?? null) : null,
      itemIds: (v.inventory_items ?? []).map((i) => i.inventory_item_id),
      kit: isKit(v),
      canCountOn: kind === "untracked" && !isKit(v),
      levels,
      available: sellable(levels, locations),
      status: row?.status ?? "out",
      found: !!row,
    };
  });
}

/**
 * The tile: units that can be sold over the counted variants, and at how many locations the shop
 * sells from they lie. null when no variant is counted.
 */
export function stockSummary(
  views: readonly VariantStock[],
  locations: readonly StockLocation[],
): { units: number; places: number; atNoLocation: boolean } | null {
  const counted = views.filter((v) => v.kind !== "untracked");
  if (!counted.length) return null;
  const places = locations.filter(
    (l) => l.sells && counted.some((v) => (v.levels[l.id]?.stocked ?? 0) > 0),
  );
  return {
    units: counted.reduce((n, v) => n + v.available, 0),
    places: places.length,
    // A kit whose parts lie at different locations is counted, with no whole set anywhere.
    atNoLocation: counted.every((v) => v.kind !== "kit" && Object.keys(v.levels).length === 0),
  };
}

/** Counted variants whose row was not found: their stock is unknown. */
export const unread = (views: readonly VariantStock[]) =>
  views.filter((v) => v.kind !== "untracked" && !v.found);

/** What the card shows. */
export type ProductStock = {
  views: VariantStock[];
  locations: StockLocation[];
  /** The product's state in the shop. */
  state: StockState;
};

/** A counted variant has no row in the answer. */
export class StockUnreadError extends Error {}

/**
 * The product's stock, whole or not at all: a counted variant without a row fails the read, so
 * the card never shows "not counted" or 0 for it, and keeps the last good answer.
 */
export async function readStock(productId: string): Promise<ProductStock> {
  const [{ product }, { locations, rows, product_status }] = await Promise.all([
    adminFetch<{ product: { variants?: StockVariant[] | null } }>(
      productPath(productId, STOCK_PRODUCT_FIELDS),
    ),
    adminFetch<StockAnswer>(`/admin/stock-by-location?product_id=${productId}&limit=100`),
  ]);
  const views = variantStock(product.variants ?? [], rows, locations);
  if (unread(views).length) throw new StockUnreadError("a counted variant has no stock row");
  return { views, locations, state: product_status };
}

/** The read the Stock card and the Activity card share. */
export const stockQuery = (productId: string) => ({
  queryKey: ["stock", productId],
  queryFn: () => readStock(productId),
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  // Offline, a read fails like any other instead of waiting with the old numbers on the screen.
  networkMode: "always" as const,
});

/** The number on hand of a stock item at a location; undefined when it has none there. */
export const onHandAt = (stock: ProductStock | undefined, itemId: string, locationId: string) =>
  stock?.views.find((v) => v.itemId === itemId)?.levels[locationId]?.stocked;

/**
 * A number typed for one location, kept by the card until it is settled: through a failed save or
 * read, and while the panel is closed.
 */
export type Draft = {
  text: string;
  /**
   * The number on hand that was on the screen when typing began. The save sends it as
   * `expected_quantity`, so a change nobody saw is never written over. It moves only when a
   * refused save shows the new number (`now`).
   */
  seen: number;
  /** The save was refused because the stock is this now; shown until the draft is settled. */
  now?: number;
  /** `now` is there because someone else counted this location first. */
  started?: boolean;
  saving?: boolean;
  /** Why the last save failed. `busy`: the stock lock. `unclear`: changed, new number unread. */
  problem?: ApiState | "busy" | "unclear";
  /** It was saved; the read of this time is older, so this number is shown until the next one. */
  savedAt?: number;
  /** For a first count: the chosen location. */
  place?: string;
};

/** The draft to show; undefined once the stock was read again after its save. */
export const openDraft = (draft: Draft | undefined, readAt: number) =>
  draft?.savedAt !== undefined && draft.savedAt !== readAt && !draft.saving ? undefined : draft;

/** Something typed that is not saved yet. */
export const isUnsaved = (draft: Draft | undefined) => !!draft && draft.savedAt === undefined;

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
