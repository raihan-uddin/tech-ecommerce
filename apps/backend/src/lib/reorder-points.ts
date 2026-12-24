import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { REORDER_POINT_MODULE } from "../modules/reorder-point";
import type ReorderPointModuleService from "../modules/reorder-point/service";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import type { StaffAccess } from "../modules/staff-rbac/service";
import { outsideOwnLocation } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";
import { replaceSettingValue } from "./shop-setting-value";
import { loadStockByLocation, type StockRow } from "./stock-by-location";

/**
 * Reorder points (issue 316) on the Stock by location rows (issue 315).
 *
 * A point says "reorder when no more than this many can be sold". `location_id` null compares
 * the units that can be sold over all the locations of the row; a location id compares the units
 * at that location (stocked − reserved; no level there = 0).
 *
 * The status of a row that has a point: `out` when nothing can be sold, `low` when any of its
 * points is reached (stock at or below it), else `in`. A row without a point keeps the shop's
 * stock state (the product's own low-stock level, else Settings → Stock: low below that level).
 */
export type Point = { variant_id: string; location_id: string | null; quantity: number };

export type RowReorder = {
  /** The point over all locations, or null when none is set. */
  reorder_at: number | null;
  /** The points of single locations, by location id. */
  reorder_at_by_location: Record<string, number>;
};

/** A point that is reached: `location_id` null = over all locations. */
export type ReorderHit = { location_id: string | null; available: number; reorder_at: number };

/** The row's points that are reached, the all-locations one first. */
export function reorderHits(row: StockRow & RowReorder): ReorderHit[] {
  const hits: ReorderHit[] = [];
  if (row.reorder_at !== null && row.available <= row.reorder_at) {
    hits.push({ location_id: null, available: row.available, reorder_at: row.reorder_at });
  }
  for (const [location_id, reorder_at] of Object.entries(row.reorder_at_by_location)) {
    const level = row.levels[location_id];
    const available = level ? level.stocked - level.reserved : 0;
    if (available <= reorder_at) hits.push({ location_id, available, reorder_at });
  }
  return hits;
}

/** The rows with their points (of the locations shown only) and the status that follows. */
export function withReorderPoints<T extends StockRow>(
  rows: T[],
  points: Point[],
  locationIds: string[],
): (T & RowReorder)[] {
  const shown = new Set(locationIds);
  const byVariant = new Map<string, Point[]>();
  for (const p of points) {
    if (p.location_id !== null && !shown.has(p.location_id)) continue;
    byVariant.set(p.variant_id, [...(byVariant.get(p.variant_id) ?? []), p]);
  }
  return rows.map((r) => {
    const own = byVariant.get(r.variant_id) ?? [];
    const row = {
      ...r,
      reorder_at: own.find((p) => p.location_id === null)?.quantity ?? null,
      reorder_at_by_location: Object.fromEntries(
        own.flatMap((p) => (p.location_id === null ? [] : [[p.location_id, p.quantity]])),
      ),
    };
    if (!own.length) return row;
    const status = row.available <= 0 ? "out" : reorderHits(row).length ? "low" : "in";
    return { ...row, status };
  });
}

type StoredPoint = Point & { id: string };
/** A stored point as the admin API returns it. */
export const pointOf = (r: StoredPoint): StoredPoint => ({
  id: r.id,
  variant_id: r.variant_id,
  location_id: r.location_id ?? null,
  quantity: r.quantity,
});

export async function listPoints(container: MedusaContainer): Promise<Point[]> {
  const rows = await container
    .resolve<ReorderPointModuleService>(REORDER_POINT_MODULE)
    .listReorderPoints({}, { select: ["variant_id", "location_id", "quantity"] });
  return rows.map((r) => ({
    variant_id: r.variant_id,
    location_id: r.location_id ?? null,
    quantity: r.quantity,
  }));
}

/**
 * Soft-deletes the points of variants that no longer exist. A variant left out of a product update
 * is removed without a `product-variant.deleted` event (issue 1736), so the subscriber
 * `reorder-point-cleanup` does not hear of it; the daily job calls this. Such a variant leaves no
 * row to prove it is gone, so an answer with holes must not count as one: nothing is deleted when
 * no variant comes back, or when a second read of the missing ones finds any of them.
 */
export async function removeOrphanPoints(container: MedusaContainer): Promise<number> {
  const service = container.resolve<ReorderPointModuleService>(REORDER_POINT_MODULE);
  const points = await service.listReorderPoints({}, { select: ["id", "variant_id"] });
  const ids = [...new Set(points.map((p) => p.variant_id))];
  if (!ids.length) return 0;
  const existing = async (id: string[]) => {
    const rows = await container
      .resolve(Modules.PRODUCT)
      .listProductVariants({ id }, { select: ["id"], take: null });
    return new Set(rows.map((v) => v.id));
  };
  const known = await existing(ids);
  const missing = ids.filter((id) => !known.has(id));
  if (!missing.length) return 0;
  const again = known.size ? await existing(missing) : null;
  if (!again || again.size) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `[stock] reorder points not cleaned: the catalogue returned ${known.size} of ${ids.length} variants with a point` +
          (again ? `, then ${again.size} of the missing ones` : ""),
      );
    return 0;
  }
  const gone = new Set(missing);
  const orphans = points.filter((p) => gone.has(p.variant_id)).map((p) => p.id);
  await service.softDeleteReorderPoints(orphans);
  return orphans.length;
}

// --- The daily reorder list (job `reorder-report`) ---

export const REORDER_REPORT_KEY = "reorder_report";
/**
 * The list is for a person to read: past this many lines only the count goes up. The stored list
 * keeps this many of each location (and of the all-locations points), so the list and count of
 * staff limited to one location are not cut by the others' lines (issue 1736).
 */
export const REORDER_REPORT_MAX = 500;

export type ReorderReportItem = ReorderHit & {
  variant_id: string;
  product_id: string;
  product_title: string;
  variant_title: string | null;
  sku: string | null;
};
export type ReorderReport = {
  generated_at: string | null;
  /** Every reached point, also those past the first `REORDER_REPORT_MAX`. */
  count: number;
  items: ReorderReportItem[];
};

/** As stored: how many points are reached per location id ("" = the all-locations points). */
type StoredReport = ReorderReport & { counts?: Record<string, number> };

/** The counts per location, and the first `max` lines of each, in the list's order. */
export function capPerLocation<T extends { location_id: string | null }>(items: T[], max: number) {
  const counts: Record<string, number> = {};
  const kept = items.filter((i) => {
    const key = i.location_id ?? "";
    counts[key] = (counts[key] ?? 0) + 1;
    return counts[key] <= max;
  });
  return { counts, items: kept };
}

const EMPTY: ReorderReport = { generated_at: null, count: 0, items: [] };

/**
 * Works out which reorder points are reached now and stores the list as one shop setting,
 * replacing the last one: a second run on the same stock stores the same list. Returns it.
 */
export async function runReorderReport(
  container: MedusaContainer,
  now = new Date(),
): Promise<ReorderReport> {
  const everything: StaffAccess = { role: OWNER_ROLE, permissions: [], disabled: false };
  const [{ locations, rows }, points] = await Promise.all([
    loadStockByLocation(container, everything),
    listPoints(container),
  ]);
  const items = withReorderPoints(
    rows,
    points,
    locations.map((l) => l.id),
  ).flatMap((row) =>
    reorderHits(row).map((hit) => ({
      ...hit,
      variant_id: row.variant_id,
      product_id: row.product_id,
      product_title: row.product_title,
      variant_title: row.variant_title,
      sku: row.sku,
    })),
  );
  const report: StoredReport = {
    generated_at: now.toISOString(),
    count: items.length,
    ...capPerLocation(items, REORDER_REPORT_MAX),
  };
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const [row] = await settings.listShopSettings({ key: REORDER_REPORT_KEY }, { take: 1 });
  // Replaced whole: the module's update merges JSON, and a list must not keep old lines.
  if (row) await replaceSettingValue(container, row.id, report as Record<string, unknown>);
  else
    await settings.createShopSettings({
      key: REORDER_REPORT_KEY,
      value: report as Record<string, unknown>,
    });
  return report;
}

/**
 * The stored list for this staff member. Staff limited to a location get the lines of their own
 * location only (not the all-locations lines, which count other locations' stock).
 */
export async function readReorderReport(
  container: MedusaContainer,
  access: StaffAccess,
): Promise<ReorderReport> {
  const stored = await container
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<StoredReport>(REORDER_REPORT_KEY);
  if (!stored || !Array.isArray(stored.items)) return EMPTY;
  // Limited to a location: any other location (here: none) is outside their own.
  const { generated_at, count, counts } = stored;
  if (!outsideOwnLocation(access, "")) {
    return { generated_at, count, items: stored.items.slice(0, REORDER_REPORT_MAX) };
  }
  const items = stored.items.filter((i) => i.location_id === access.location_id);
  // A list stored before the counts existed: the lines are all there is to count.
  return { generated_at, count: counts ? (counts[access.location_id!] ?? 0) : items.length, items };
}
