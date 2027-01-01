import { ApiError, type ApiState } from "./api-state.ts";
import { parseQuantity, type StockAnswer, type StockLocation, type StockRow } from "./stock.ts";

/**
 * The stock columns of Catalogue → Prices (issue 2319): the number on hand per location for the
 * page's variants, from GET /admin/stock-by-location (one request per 100 rows), and the numbers
 * typed there. The API decides the rest, as on the product screen's Stock card (lib/stock.ts):
 * where this person may change stock (`editable`), "changed meanwhile" (`expected_quantity`),
 * the stock lock and the activity log.
 */

/** The stock of the page's products: at most 50 ids, so one path. */
export const pageStockPath = (productIds: readonly string[], offset = 0): `/admin/${string}` =>
  `/admin/stock-by-location?product_ids=${productIds.join(",")}&limit=100&offset=${offset}`;

export type PageStock = { locations: StockLocation[]; rows: Map<string, StockRow> };

/** Every row of the page's products, page after page of the answer. */
export async function readPageStock(
  productIds: readonly string[],
  get: (path: `/admin/${string}`) => Promise<StockAnswer>,
): Promise<PageStock> {
  const rows = new Map<string, StockRow>();
  let answer = await get(pageStockPath(productIds));
  for (let offset = answer.rows.length; ; offset += answer.rows.length) {
    for (const r of answer.rows) rows.set(r.variant_id, r);
    if (!answer.rows.length || offset >= answer.count) break;
    answer = await get(pageStockPath(productIds, offset));
  }
  return { locations: answer.locations, rows };
}

/**
 * One cell: a variant at one location.
 * - `untracked`: not counted (no row): customers can order any number.
 * - `kit`: a kit, a bundle of several units, or no stock item: read-only, changed on its parts.
 * - `none`: no stock here yet; a first count is made on the product page.
 * - `read`: this person may not change stock here.
 * - `edit`: a number that can be changed.
 */
export type CellKind = "untracked" | "kit" | "none" | "read" | "edit";

export function cellOf(
  row: StockRow | undefined,
  place: StockLocation,
): { kind: CellKind; stocked: number | null; reserved: number } {
  const level = row?.levels[place.id];
  const stocked = level?.stocked ?? null;
  const reserved = level?.reserved ?? 0;
  if (!row) return { kind: "untracked", stocked: null, reserved: 0 };
  if (!row.inventory_item_id) return { kind: "kit", stocked, reserved };
  if (!level) return { kind: "none", stocked: null, reserved: 0 };
  return { kind: place.editable ? "edit" : "read", stocked, reserved };
}

export const cellKey = (variantId: string, locationId: string) => `${variantId}:${locationId}`;

/**
 * A number typed in a cell. `seen`: the number on hand when typing began, sent as
 * `expected_quantity` so a change nobody saw is never written over; it moves only when a refused
 * save shows the new number.
 */
export type StockDraft = { text: string; seen: number };

/** What a Save sends for one cell. */
export type StockChange = {
  key: string;
  variantId: string;
  itemId: string;
  locationId: string;
  quantity: number;
  seen: number;
};

/**
 * The changed cells, in the table's order, and the ones whose number is not one the API takes.
 * A cell at the number seen is no change.
 */
export function stockChanges(
  variantIds: readonly string[],
  stock: PageStock | undefined,
  drafts: Readonly<Record<string, StockDraft>>,
): { valid: StockChange[]; invalid: string[] } {
  const valid: StockChange[] = [];
  const invalid: string[] = [];
  if (!stock) return { valid, invalid };
  for (const variantId of variantIds) {
    const row = stock.rows.get(variantId);
    for (const place of stock.locations) {
      const key = cellKey(variantId, place.id);
      const draft = drafts[key];
      const cell = cellOf(row, place);
      if (!draft || cell.kind !== "edit") continue;
      const quantity = parseQuantity(draft.text);
      if (quantity === null) invalid.push(key);
      // The number seen is what the save sends as expected: typing it again changes nothing.
      else if (quantity !== draft.seen) {
        valid.push({
          key,
          variantId,
          itemId: row!.inventory_item_id!,
          locationId: place.id,
          quantity,
          seen: draft.seen,
        });
      }
    }
  }
  return { valid, invalid };
}

/** The request that saves one cell: the Stock card's route and body. */
export const stockRequest = (c: StockChange) => ({
  path: `/admin/inventory-items/${c.itemId}/location-levels/${c.locationId}` as const,
  body: { stocked_quantity: c.quantity, expected_quantity: c.seen },
});

/**
 * Why a cell was not saved. `changed`: someone else changed the number (it is `now`); `busy`: the
 * number is as seen, so the 409 was the stock lock; `unclear`: a 409 whose new number could not
 * be read.
 */
export type StockFailure = ApiState | "changed" | "busy" | "unclear";

/**
 * A failed save's reason. The API answers 409 both for a changed number and for the stock lock:
 * the number read again after it tells them apart (as the Stock card).
 */
export function stockFailure(
  error: unknown,
  seen: number,
  now: number | null | undefined,
): StockFailure {
  const state = error instanceof ApiError ? error.state : "error";
  if (state !== "conflict") return state;
  if (now === null || now === undefined) return "unclear";
  return now === seen ? "busy" : "changed";
}
