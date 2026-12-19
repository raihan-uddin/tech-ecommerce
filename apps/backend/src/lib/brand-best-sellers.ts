import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { countUnitsSold, UNITS_SOLD_TTL_MS } from "./builder/units-sold";

/**
 * Best-sellers on the brand hub (issue 165, owner 19 Dec 2026): each brand's published products
 * ranked by units sold in the last 30 days. "Sold" is the builder's rule (#1458,
 * `countUnitsSold`): delivered units on the current order version, not drafts, deleted or
 * cancelled orders, returns subtracted, the fee line left out. The storefront keeps the ones in
 * stock and shows the section only when enough are left.
 *
 * Only product handles leave this module, in rank order: no counts, order or customer data.
 */
export const BEST_SELLERS_WINDOW_DAYS = 30;
/** Ranked handles per brand: more than the hub shows, so out-of-stock ones can be skipped. */
export const BEST_SELLERS_LIMIT = 20;

/** Brand id → its published products' handles, most units first (ties: handle A–Z). */
export async function rankBrandBestSellers(
  container: MedusaContainer,
  now = new Date(),
): Promise<Map<string, string[]>> {
  const units = await countUnitsSold(container, BEST_SELLERS_WINDOW_DAYS, now);
  if (!units.size) return new Map();
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = (await pg.raw(
    `select v.id as variant_id, p.handle, l.brand_id
       from product_variant v
       join product p on p.id = v.product_id and p.deleted_at is null and p.status = 'published'
       join product_product_brand_brand l on l.product_id = p.id and l.deleted_at is null
      where v.id = any(?)`,
    [[...units.keys()]],
  )) as { rows: { variant_id: string; handle: string; brand_id: string }[] };

  const perBrand = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const products = perBrand.get(r.brand_id) ?? new Map<string, number>();
    products.set(r.handle, (products.get(r.handle) ?? 0) + (units.get(r.variant_id) ?? 0));
    perBrand.set(r.brand_id, products);
  }
  return new Map(
    [...perBrand].map(([brand, products]) => [
      brand,
      [...products]
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
        .slice(0, BEST_SELLERS_LIMIT)
        .map(([handle]) => handle),
    ]),
  );
}

/**
 * The ranking, kept per process for an hour (the builder's `UNITS_SOLD_TTL_MS`): one aggregate
 * for every brand, never one query per request. A failed read is not kept.
 */
let cache: { at: number; ranked: Promise<Map<string, string[]>> } | null = null;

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

/** Drops the cached ranking (between tests). */
export function resetBrandBestSellersCache() {
  cache = null;
}
