import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { JOB_ALERT } from "./job-alerts";
import { shopChannelId } from "./shop-channel";

/**
 * Stock state (#182, data-model.md §2.6, modules-and-apis §1.4): the available quantity
 * (stocked − reserved, at the one location the shop sells from that has the most) against the
 * product's own `metadata.in_stock_min` (issue 817) or else `shop_settings.stock.in_stock_min` (default 4):
 * ≥ min → in stock; 1 … min−1 → low (with the count); 0 → out of stock.
 * The exact quantity never leaves the API: customers see the state, and the count only when low.
 */
/** Store API and search index values (storefront contract, product-owner decision 3 Dec). */
export type StockState = "in" | "low" | "out";
/** `expected_date` (`YYYY-MM-DD`): only when out and a restock is expected (lib/expected-restock). */
export type Stock = { stock_state: StockState; low_stock_qty?: number; expected_date?: string };

export const DEFAULT_IN_STOCK_MIN = 4;
const SHOP_SETTINGS_MODULE = "shop_settings"; // #367; optional until that module is installed

/** `null` quantity = stock not tracked (manage_inventory off): always in stock. */
export function stockOf(qty: number | null, inStockMin = DEFAULT_IN_STOCK_MIN): Stock {
  if (qty === null || qty >= inStockMin) return { stock_state: "in" };
  if (qty <= 0) return { stock_state: "out" };
  return { stock_state: "low", low_stock_qty: qty };
}

/**
 * A product's own low-stock level (`metadata.in_stock_min`, issue 817), or null to use the shop's.
 * Set through `POST /admin/products/:id/stock-threshold` only (audited).
 */
export const PRODUCT_IN_STOCK_MIN = "in_stock_min";
export function productInStockMin(metadata: Record<string, unknown> | null | undefined) {
  const v = metadata?.[PRODUCT_IN_STOCK_MIN];
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1000 ? v : null;
}

/** `in_stock_min` from shop settings, or the default when unset or the module is absent. */
export async function inStockMin(container: MedusaContainer): Promise<number> {
  if (!container.hasRegistration(SHOP_SETTINGS_MODULE)) return DEFAULT_IN_STOCK_MIN;
  const settings = container.resolve<{
    getSetting(key: string): Promise<{ in_stock_min?: number } | null>;
  }>(SHOP_SETTINGS_MODULE);
  const min = (await settings.getSetting("stock"))?.in_stock_min;
  return typeof min === "number" && min >= 1 ? min : DEFAULT_IN_STOCK_MIN;
}

export type OutOfStockListing = "last" | "natural" | "hide";

/** Where listings put sold-out products (`stock.out_of_stock_listing`, issue 817); default `last`. */
export async function outOfStockListing(container: MedusaContainer): Promise<OutOfStockListing> {
  if (!container.hasRegistration(SHOP_SETTINGS_MODULE)) return "last";
  const v = (
    await container
      .resolve<{ getSetting(key: string): Promise<{ out_of_stock_listing?: string } | null> }>(
        SHOP_SETTINGS_MODULE,
      )
      .getSetting("stock")
  )?.out_of_stock_listing;
  return v === "natural" || v === "hide" ? v : "last";
}

/**
 * The stock locations the shop sells from (issue 1761): those linked to its own sales channel
 * (lib/shop-channel.ts), which is what Medusa's cart counts. A deleted location, or one linked to
 * another channel only, is not among them.
 *
 * null when there is none: the link is missing, so the cart refuses every product. That is a
 * setup mistake, never a sold-out shop, so it is reported (log-alerts.sh emails the owner) and
 * stock is counted at every location. A failed read throws, as a failed stock read does.
 */
export type SellableLocations = ReadonlySet<string> | null;

const ALERT_EVERY_MS = 60 * 60_000;
let alertedAt = 0;

export async function sellableLocations(container: MedusaContainer): Promise<SellableLocations> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const id = await shopChannelId(container);
  const { data: channels } = id
    ? await query.graph({
        entity: "sales_channel",
        fields: ["id", "stock_locations.id"],
        filters: { id },
      })
    : { data: [] };
  const linked = (
    (channels[0] as { stock_locations?: ({ id: string } | null)[] | null } | undefined)
      ?.stock_locations ?? []
  ).flatMap((l) => (l ? [l.id] : []));
  if (linked.length) {
    alertedAt = 0;
    return new Set(linked);
  }
  if (Date.now() - alertedAt >= ALERT_EVERY_MS) {
    alertedAt = Date.now();
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(
        `${JOB_ALERT} stock: no stock location is linked to the shop's sales channel (${id ?? "none set"}): ` +
          "customers cannot add tracked products to the cart. Link one in admin: Settings, Locations & Shipping.",
      );
  }
  return null;
}

/** What `variantQty` needs of a variant; select it with `VARIANT_QTY_FIELDS`. */
export type VariantLevels = {
  manage_inventory?: boolean | null;
  inventory_items?:
    | {
        required_quantity?: number | null;
        inventory?: {
          location_levels?:
            | { location_id?: string; stocked_quantity?: unknown; reserved_quantity?: unknown }[]
            | null;
        } | null;
      }[]
    | null;
};

export const VARIANT_QTY_FIELDS = [
  "manage_inventory",
  "inventory_items.required_quantity",
  "inventory_items.inventory.location_levels.location_id",
  "inventory_items.inventory.location_levels.stocked_quantity",
  "inventory_items.inventory.location_levels.reserved_quantity",
];

export type VariantRow = VariantLevels & {
  id: string;
  product_id: string;
  product?: { metadata?: Record<string, unknown> | null } | null;
};

const VARIANT_STOCK_FIELDS = ["id", "product_id", "product.metadata", ...VARIANT_QTY_FIELDS];

const partQty = (
  part: NonNullable<VariantLevels["inventory_items"]>[number],
  at: (locationId: string) => boolean,
) =>
  Math.floor(
    (part.inventory?.location_levels ?? [])
      .filter((l) => at(l.location_id ?? ""))
      .reduce((n, l) => n + Number(l.stocked_quantity ?? 0) - Number(l.reserved_quantity ?? 0), 0) /
      Math.max(1, part.required_quantity ?? 1),
  );

/**
 * Units of a variant one order line can have now (`sellableLocations`; null = every location);
 * null when its stock is not tracked. An order line comes from one location (issue 1775), so this
 * is the location with the most, and a set counts only where all its parts are.
 */
export function variantQty(v: VariantLevels, locations: SellableLocations): number | null {
  if (v.manage_inventory === false) return null;
  const items = v.inventory_items ?? [];
  const at = new Set(
    items.flatMap((it) => (it.inventory?.location_levels ?? []).map((l) => l.location_id ?? "")),
  );
  return Math.max(
    0,
    ...[...at]
      .filter((id) => !locations || locations.has(id))
      .map((id) => Math.min(...items.map((it) => partQty(it, (l) => l === id)))),
  );
}

/**
 * Units of a variant at all these locations together, wherever its parts are: what a shop-wide
 * reorder point compares, never what a customer can buy (`variantQty`).
 */
export function totalQty(v: VariantLevels, locations: SellableLocations): number {
  const items = v.inventory_items ?? [];
  if (!items.length) return 0;
  return Math.max(
    0,
    Math.min(...items.map((it) => partQty(it, (l) => !locations || locations.has(l)))),
  );
}

export type ProductStock = Stock & { variants: Record<string, Stock> };

/** Units each variant of these products can sell now (null = not tracked), by variant id. */
export async function variantAvailability(
  container: MedusaContainer,
  productIds: string[],
): Promise<Record<string, number | null>> {
  if (!productIds.length) return {};
  const [locations, { data }] = await Promise.all([
    sellableLocations(container),
    container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: VARIANT_STOCK_FIELDS,
      filters: { product_id: productIds },
    }),
  ]);
  return Object.fromEntries((data as VariantRow[]).map((v) => [v.id, variantQty(v, locations)]));
}

/** What the stock of these products is worked out from: one read of their variants' levels. */
export type VariantStock = {
  min: number;
  locations: SellableLocations;
  variants: VariantRow[];
};

export async function loadVariantStock(
  container: MedusaContainer,
  productIds: string[],
): Promise<VariantStock> {
  const [min, locations, { data }] = await Promise.all([
    inStockMin(container),
    sellableLocations(container),
    container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: VARIANT_STOCK_FIELDS,
      filters: { product_id: productIds },
    }),
  ]);
  return { min, locations, variants: data as VariantRow[] };
}

/** Stock state of each product (variants summed) and of each of its variants. */
export async function getStockState(
  container: MedusaContainer,
  productIds: string[],
): Promise<Record<string, ProductStock>> {
  if (!productIds.length) return {};
  return stockStates(await loadVariantStock(container, productIds), productIds);
}

/** `getStockState` from a read already made. */
export function stockStates(
  { min, locations, variants }: VariantStock,
  productIds: string[],
): Record<string, ProductStock> {
  const out: Record<string, ProductStock> = {};
  const totals: Record<string, number | null> = {};
  // A product's own level (issue 817) wins over the shop's.
  const mins: Record<string, number> = {};
  for (const v of variants) {
    const own = (mins[v.product_id] ??= productInStockMin(v.product?.metadata) ?? min);
    const qty = variantQty(v, locations);
    out[v.product_id] ??= { stock_state: "out", variants: {} };
    out[v.product_id]!.variants[v.id] = stockOf(qty, own);
    const prev = totals[v.product_id];
    totals[v.product_id] = prev === null || qty === null ? null : (prev ?? 0) + qty;
  }
  for (const id of productIds) {
    const variants = out[id]?.variants ?? {};
    out[id] = { ...stockOf(id in totals ? totals[id]! : 0, mins[id] ?? min), variants };
  }
  return out;
}

/**
 * A product's units by location (issue 2312), its variants summed: stocked minus reserved, and a
 * kit or bundle counts as many as its scarcest part allows there. `total` is the sum of the
 * locations the shop sells from, so it never exceeds what the listed locations add up to (a kit's
 * parts at two locations make no kit; issue 2329). Only locations where a variant has a level are
 * listed. null when a variant's stock is not counted (managed inventory off).
 */
export function productStockByLocation(
  variants: readonly VariantLevels[],
  locations: SellableLocations,
): { total: number; by_location: Record<string, number> } | null {
  if (variants.some((v) => v.manage_inventory === false)) return null;
  const byLocation: Record<string, number> = {};
  for (const v of variants) {
    const items = v.inventory_items ?? [];
    const at = new Set(
      items.flatMap((it) => (it.inventory?.location_levels ?? []).map((l) => l.location_id ?? "")),
    );
    for (const id of at) {
      const units = Math.max(0, Math.min(...items.map((it) => partQty(it, (l) => l === id))));
      byLocation[id] = (byLocation[id] ?? 0) + units;
    }
  }
  const total = Object.entries(byLocation)
    .filter(([id]) => !locations || locations.has(id))
    .reduce((sum, [, units]) => sum + units, 0);
  return { total, by_location: byLocation };
}
