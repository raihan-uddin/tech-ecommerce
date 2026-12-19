import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { countUnitsSold, UNITS_SOLD_TTL_MS } from "./builder/units-sold";
import { getStockState } from "./stock-state";

/**
 * Best-sellers on the brand hub (issue 165, owner 19 Dec 2026): each brand's published products
 * ranked by units sold in the last 30 days. "Sold" is the builder's rule (#1458,
 * `countUnitsSold`): delivered units on the current order version, not drafts, deleted or
 * cancelled orders, returns subtracted, the fee line left out.
 *
 * Only product handles leave the store route, in rank order: no counts, order or customer data.
 */
export const BEST_SELLERS_WINDOW_DAYS = 30;
/** Ranked products kept per brand: more than are returned, so out-of-stock ones can be skipped. */
export const BEST_SELLERS_LIMIT = 20;
/** Handles the store route returns at most (the hub shows five). */
export const BEST_SELLERS_RETURNED = 10;

export type RankedProduct = { id: string; handle: string };

/** Brand id → its published products, most units first (ties: handle A–Z). */
export async function rankBrandBestSellers(
  container: MedusaContainer,
  now = new Date(),
): Promise<Map<string, RankedProduct[]>> {
  const units = await countUnitsSold(container, BEST_SELLERS_WINDOW_DAYS, now);
  if (!units.size) return new Map();
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = (await pg.raw(
    `select v.id as variant_id, p.id as product_id, p.handle, l.brand_id
       from product_variant v
       join product p on p.id = v.product_id and p.deleted_at is null and p.status = 'published'
       join product_product_brand_brand l on l.product_id = p.id and l.deleted_at is null
      where v.id = any(?)`,
    [[...units.keys()]],
  )) as {
    rows: { variant_id: string; product_id: string; handle: string; brand_id: string }[];
  };

  const perBrand = new Map<string, Map<string, { p: RankedProduct; units: number }>>();
  for (const r of rows) {
    const products = perBrand.get(r.brand_id) ?? new Map();
    const row = products.get(r.product_id) ?? {
      p: { id: r.product_id, handle: r.handle },
      units: 0,
    };
    row.units += units.get(r.variant_id) ?? 0;
    products.set(r.product_id, row);
    perBrand.set(r.brand_id, products);
  }
  return new Map(
    [...perBrand].map(([brand, products]) => [
      brand,
      [...products.values()]
        .sort((a, b) => b.units - a.units || a.p.handle.localeCompare(b.p.handle))
        .slice(0, BEST_SELLERS_LIMIT)
        .map((r) => r.p),
    ]),
  );
}

/**
 * The ranking, kept per process for an hour (the builder's `UNITS_SOLD_TTL_MS`): one aggregate
 * for every brand, never one query per request. A failed read is not kept.
 */
let cache: { at: number; ranked: Promise<Map<string, RankedProduct[]>> } | null = null;

export function cachedBrandBestSellers(container: MedusaContainer) {
  if (!cache || Date.now() - cache.at > UNITS_SOLD_TTL_MS) {
    const ranked = rankBrandBestSellers(container);
    cache = { at: Date.now(), ranked };
    ranked.catch(() => {
      if (cache?.ranked === ranked) cache = null;
    });
  }
  return cache.ranked;
}

/**
 * A brand's best-sellers as the store route returns them: the ranked products that can be sold
 * now (stock not "out"; the ranking already holds published ones only), at most
 * `BEST_SELLERS_RETURNED` handles.
 */
export async function sellableBestSellers(
  container: MedusaContainer,
  ranked: readonly RankedProduct[],
): Promise<string[]> {
  if (!ranked.length) return [];
  const stock = await getStockState(
    container,
    ranked.map((p) => p.id),
  );
  return ranked
    .filter((p) => stock[p.id] && stock[p.id]!.stock_state !== "out")
    .slice(0, BEST_SELLERS_RETURNED)
    .map((p) => p.handle);
}

/**
 * The handles in a staff pick that are not products of this brand (issue 165 review): unknown,
 * deleted, or linked to another brand. The content route refuses a pick with any of them.
 */
export async function handlesNotOfBrand(
  container: MedusaContainer,
  brandId: string,
  handles: readonly string[],
): Promise<string[]> {
  if (!handles.length) return [];
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = (await pg.raw(
    `select p.handle
       from product p
       join product_product_brand_brand l on l.product_id = p.id and l.deleted_at is null
      where l.brand_id = ? and p.deleted_at is null and p.handle = any(?)`,
    [brandId, [...handles]],
  )) as { rows: { handle: string }[] };
  const mine = new Set(rows.map((r) => r.handle));
  return handles.filter((h) => !mine.has(h));
}

/** Drops the cached ranking (between tests). */
export function resetBrandBestSellersCache() {
  cache = null;
}
