import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

/**
 * Flash deals (issue 1073, owner decision 7 Dec 2026). A flash deal is a Medusa **sale price
 * list** that staff marked in its metadata, so the deal prices are the prices cart and checkout
 * charge. Nothing else is stored:
 *
 * - `metadata.flash_deal = true` marks the list (price lists have metadata since Medusa 2.14.2).
 * - `metadata.flash_quantities = { <product id>: units }` is the deal quantity staff entered per
 *   product, for the "claimed" bar. No quantity, no bar.
 * - `metadata.flash_sold_out = { <product id>: [prices] }`: the quantity is a cap (owner, 7 Dec
 *   2026). When the units ordered reach it, the product's prices are taken out of the list, so
 *   the normal price applies again, and kept here so they can be put back (a higher quantity, a
 *   cancelled order). See workflows/pricing/sync-flash-deal-sold-out.ts.
 *
 * A deal is **live** while the list is active, of type sale, has no rules (a list for one
 * customer group is not a public deal, and its products and counts must not reach anonymous
 * callers), and now is within `starts_at` ≤ now < `ends_at`; both dates are required (the countdown needs the end, the claimed
 * count needs the start). When several are live, the one that **ends first** is shown (then the
 * one that started first, then the lower id), so the countdown always runs to the nearest end and
 * the next deal takes over when it is reached.
 */
export const FLASH_KEY = "flash_deal";
export const QUANTITIES_KEY = "flash_quantities";
export const SOLD_OUT_KEY = "flash_sold_out";
export const MAX_DEAL_QUANTITY = 1_000_000;

export type FlashList = {
  id: string;
  status?: string | null;
  type?: string | null;
  starts_at?: Date | string | null;
  ends_at?: Date | string | null;
  /** Price-list rules (customer groups …): a list with any is never a flash deal. */
  rules_count?: number | null;
  metadata?: Record<string, unknown> | null;
};

const time = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : NaN);

export const isFlash = (list: FlashList) => list.metadata?.[FLASH_KEY] === true;

/** The list applies to some shoppers only (it has price-list rules). */
export const hasRules = (list: FlashList) => Number(list.rules_count ?? 0) > 0;

/** Marked as a flash deal with a start before its end; says nothing about status or the clock. */
export function isFlashWindow(list: FlashList): boolean {
  return (
    isFlash(list) &&
    !hasRules(list) &&
    list.type === "sale" &&
    time(list.starts_at) < time(list.ends_at)
  );
}

export function isLive(list: FlashList, now: Date): boolean {
  return (
    isFlashWindow(list) &&
    list.status === "active" &&
    time(list.starts_at) <= now.getTime() &&
    now.getTime() < time(list.ends_at)
  );
}

/** The live flash list the storefront shows now (the rule above), or null. */
export function pickLive<T extends FlashList>(lists: readonly T[], now: Date): T | null {
  const live = lists
    .filter((l) => isLive(l, now))
    .sort(
      (a, b) =>
        time(a.ends_at) - time(b.ends_at) ||
        time(a.starts_at) - time(b.starts_at) ||
        a.id.localeCompare(b.id),
    );
  return live[0] ?? null;
}

/** The deal quantities staff saved: whole units from 1, by product id; anything else is dropped. */
export function dealQuantities(metadata: FlashList["metadata"]): Record<string, number> {
  const raw = metadata?.[QUANTITIES_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      (e): e is [string, number] =>
        Number.isInteger(e[1]) && (e[1] as number) >= 1 && (e[1] as number) <= MAX_DEAL_QUANTITY,
    ),
  );
}

/** A price taken out of the list when its product sold out, as the price-list API takes it back. */
export type StoredPrice = {
  variant_id: string;
  amount: number;
  currency_code: string;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, string>;
};

/** As Medusa makes them. */
const VARIANT_ID = /^variant_[0-9A-Z]{26}$/;

/** A quantity limit: a number, or none. */
const isLimit = (v: unknown) => v == null || Number.isFinite(v);

/**
 * Our own writers (the sold-out check, a campaign's fill) store plain numbers, never texts. No upper
 * limit: Medusa's price list form has none, and a price we took out must come back.
 */
const isStoredPrice = (row: unknown): row is StoredPrice => {
  const p = (row ?? {}) as Partial<StoredPrice>;
  return (
    typeof p.variant_id === "string" &&
    VARIANT_ID.test(p.variant_id) &&
    typeof p.currency_code === "string" &&
    p.currency_code.trim() !== "" &&
    Number.isFinite(p.amount) &&
    p.amount! >= 0 &&
    isLimit(p.min_quantity) &&
    isLimit(p.max_quantity)
  );
};

/**
 * The sold-out products of the list with their saved prices. Metadata can be written by hand: rows
 * that could not be put back as a price are dropped, and products left without any.
 */
export function soldOutPrices(metadata: FlashList["metadata"]): Record<string, StoredPrice[]> {
  const raw = metadata?.[SOLD_OUT_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .map(([id, rows]) => [id, Array.isArray(rows) ? rows.filter(isStoredPrice) : []] as const)
      .filter(([, rows]) => rows.length),
  );
}

/** A price kept aside for a sold-out product that is for a customer group or region only. */
export const keptForSome = (list: FlashList) =>
  Object.values(soldOutPrices(list.metadata))
    .flat()
    .some((p) => Object.keys(p?.rules ?? {}).length > 0);

/** How long a claimed count is reused (the Store route is public and cached by the storefront). */
export const CLAIMED_TTL_MS = 30_000;
const claimedCache = new Map<string, { at: number; claimed: Record<string, number> }>();

/** Forgets the cached counts (tests). */
export function clearClaimedCache() {
  claimedCache.clear();
}

/**
 * Units of each product ordered from `since` (the deal's start) until `until` (its end), counted
 * in the database from the shop's real orders: the order lines of these products (the
 * `product_id` index), at their order's current version, on orders that are not drafts and not
 * cancelled. Every variant of the product counts, whatever price the line was sold at. Units
 * returned or refunded later still count: they were claimed.
 */
export async function countClaimed(
  container: MedusaContainer,
  productIds: readonly string[],
  since: Date,
  until: Date,
): Promise<Record<string, number>> {
  if (!productIds.length) return {};
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = (await pg.raw(
    `select li.product_id, sum(oi.quantity) as units
       from order_line_item li
       join order_item oi on oi.item_id = li.id and oi.deleted_at is null
       join "order" o on o.id = oi.order_id and o.version = oi.version
      where li.product_id = any(?)
        and li.deleted_at is null
        and o.deleted_at is null
        and o.is_draft_order = false
        and o.status <> 'canceled'
        and o.canceled_at is null
        and o.created_at >= ?
        and o.created_at < ?
      group by li.product_id`,
    [[...productIds], since, until],
  )) as { rows: { product_id: string; units: string | number }[] };
  return Object.fromEntries(rows.map((r) => [r.product_id, Number(r.units)]));
}

export const LIST_FIELDS = [
  "id",
  "status",
  "type",
  "starts_at",
  "ends_at",
  "rules_count",
  "metadata",
];

/** Every price list marked as a flash deal (any status, any dates) that is for every shopper. */
export async function listFlashLists(container: MedusaContainer): Promise<FlashList[]> {
  const lists = await container
    .resolve(Modules.PRICING)
    .listPriceLists({}, { select: LIST_FIELDS, take: null });
  return (lists as FlashList[]).filter((l) => isFlash(l) && !hasRules(l));
}

export type DealPrice = StoredPrice & {
  id: string;
  product_id: string;
  /** A rule that is not a plain "equals" (a tier by cart total): cannot be saved and put back. */
  tiered: boolean;
};

/** Whether any of a price's rules is more than attribute = value. */
export const isTiered = (rules: readonly { operator?: string | null }[]) =>
  rules.some((r) => !!r.operator && r.operator !== "eq");

/** The list's prices with their variant and product (through the variant ↔ price set link). */
export async function listDealPrices(
  container: MedusaContainer,
  listId: string,
): Promise<DealPrice[]> {
  const prices = await container
    .resolve(Modules.PRICING)
    .listPrices({ price_list_id: [listId] }, { relations: ["price_rules"], take: null });
  const sets = [...new Set(prices.map((p) => p.price_set_id).filter(Boolean))] as string[];
  if (!sets.length) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant_price_set",
    fields: ["variant_id", "price_set_id", "variant.product_id"],
    filters: { price_set_id: sets },
  });
  const variants = new Map(
    (
      data as {
        variant_id: string;
        price_set_id: string;
        variant?: { product_id?: string | null } | null;
      }[]
    ).map((r) => [r.price_set_id, { variant_id: r.variant_id, product_id: r.variant?.product_id }]),
  );
  return prices.flatMap((p): DealPrice[] => {
    const v = variants.get(p.price_set_id ?? "");
    if (!v?.product_id) return [];
    const priceRules = (p.price_rules ?? []) as {
      attribute: string;
      value: string;
      operator?: string | null;
    }[];
    const rules = Object.fromEntries(priceRules.map((r) => [r.attribute, r.value]));
    return [
      {
        id: p.id,
        product_id: v.product_id,
        variant_id: v.variant_id,
        amount: Number(p.amount),
        currency_code: p.currency_code!,
        min_quantity: p.min_quantity == null ? null : Number(p.min_quantity),
        max_quantity: p.max_quantity == null ? null : Number(p.max_quantity),
        ...(Object.keys(rules).length ? { rules } : {}),
        tiered: isTiered(priceRules),
      },
    ];
  });
}

/**
 * The deal's products in a fixed order: those with a price in the list, and those whose prices
 * were taken out because they sold out.
 */
export async function listProductIds(container: MedusaContainer, list: FlashList) {
  const priced = (await listDealPrices(container, list.id)).map((p) => p.product_id);
  return [...new Set([...priced, ...Object.keys(soldOutPrices(list.metadata))])].sort();
}

export type DealProduct = {
  id: string;
  quantity: number | null;
  claimed: number | null;
  /** The quantity was reached and the deal price stopped for this product. */
  sold_out: boolean;
  /** Its deal prices have tiered rules, so reaching the quantity does not stop them. */
  cap_blocked: boolean;
};

/**
 * The list's products with the quantity staff entered and the units claimed since the start.
 * `claimed` is a number only next to a quantity (and capped at it); orders are read only then,
 * and the count is reused for CLAIMED_TTL_MS unless `fresh` (the admin widget).
 */
export async function dealProducts(
  container: MedusaContainer,
  list: FlashList,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<DealProduct[]> {
  const prices = await listDealPrices(container, list.id);
  const out = soldOutPrices(list.metadata);
  const ids = [...new Set([...prices.map((p) => p.product_id), ...Object.keys(out)])].sort();
  const tiered = new Set(prices.filter((p) => p.tiered).map((p) => p.product_id));
  const quantities = dealQuantities(list.metadata);
  const counted = ids.filter((id) => quantities[id] !== undefined);
  let claimed: Record<string, number> | null = null;
  if (counted.length && list.starts_at && list.ends_at) {
    const since = new Date(list.starts_at);
    const until = new Date(list.ends_at);
    const key = [list.id, since.getTime(), until.getTime(), ...counted].join(":");
    const hit = claimedCache.get(key);
    if (!fresh && hit && Date.now() - hit.at < CLAIMED_TTL_MS) claimed = hit.claimed;
    else {
      claimed = await countClaimed(container, counted, since, until);
      claimedCache.clear(); // one live deal at a time: keep only the newest entry
      claimedCache.set(key, { at: Date.now(), claimed });
    }
  }
  return ids.map((id) => {
    const quantity = quantities[id] ?? null;
    return {
      id,
      quantity,
      claimed: quantity === null || !claimed ? null : Math.min(claimed[id] ?? 0, quantity),
      sold_out: id in out,
      cap_blocked: tiered.has(id),
    };
  });
}

/**
 * Of `ids`, the products a shopper can see: published and in one of the sales channels of the
 * request's publishable key. Drafts and products of other channels are never named.
 */
export async function visibleProductIds(
  container: MedusaContainer,
  ids: readonly string[],
  salesChannelIds: readonly string[],
): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "status", "sales_channels.id"],
    filters: { id: [...ids] },
  });
  const rows = data as {
    id: string;
    status?: string;
    sales_channels?: ({ id: string } | null)[];
  }[];
  return new Set(
    rows
      .filter(
        (p) =>
          p.status === "published" &&
          (p.sales_channels ?? []).some((c) => c && salesChannelIds.includes(c.id)),
      )
      .map((p) => p.id),
  );
}
