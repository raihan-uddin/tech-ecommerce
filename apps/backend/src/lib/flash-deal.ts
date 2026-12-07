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
 *
 * A deal is **live** while the list is active, of type sale, and now is within
 * `starts_at` ≤ now < `ends_at`; both dates are required (the countdown needs the end, the claimed
 * count needs the start). When several are live, the one that **ends first** is shown (then the
 * one that started first, then the lower id), so the countdown always runs to the nearest end and
 * the next deal takes over when it is reached.
 */
export const FLASH_KEY = "flash_deal";
export const QUANTITIES_KEY = "flash_quantities";
export const MAX_DEAL_QUANTITY = 1_000_000;

export type FlashList = {
  id: string;
  status?: string | null;
  type?: string | null;
  starts_at?: Date | string | null;
  ends_at?: Date | string | null;
  metadata?: Record<string, unknown> | null;
};

const time = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : NaN);

export const isFlash = (list: FlashList) => list.metadata?.[FLASH_KEY] === true;

/** Marked as a flash deal with a start before its end; says nothing about status or the clock. */
export function isFlashWindow(list: FlashList): boolean {
  return isFlash(list) && list.type === "sale" && time(list.starts_at) < time(list.ends_at);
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

type OrderRow = {
  status?: string | null;
  canceled_at?: unknown;
  items?: ({ product_id?: string | null; quantity?: unknown } | null)[] | null;
};

/** Units per product on the orders given; cancelled orders do not count. */
export function sumClaimed(orders: readonly OrderRow[], productIds: ReadonlySet<string>) {
  const claimed: Record<string, number> = {};
  for (const order of orders) {
    if (order.canceled_at || order.status === "canceled") continue;
    for (const item of order.items ?? []) {
      const id = item?.product_id;
      const quantity = Number(item?.quantity);
      if (!id || !productIds.has(id) || !Number.isFinite(quantity)) continue;
      claimed[id] = (claimed[id] ?? 0) + quantity;
    }
  }
  return claimed;
}

const ORDER_PAGE = 200;

/**
 * Units of each product ordered from `since` (the deal's start) until `until` (its end), counted
 * from the shop's real orders. Draft and cancelled orders do not count. Every variant of the
 * product counts, whatever price the line was sold at.
 */
export async function countClaimed(
  container: MedusaContainer,
  productIds: readonly string[],
  since: Date,
  until: Date,
): Promise<Record<string, number>> {
  if (!productIds.length) return {};
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const wanted = new Set(productIds);
  const total: Record<string, number> = {};
  for (let skip = 0; ; skip += ORDER_PAGE) {
    const { data } = await query.graph({
      entity: "order",
      fields: ["id", "status", "canceled_at", "items.product_id", "items.quantity"],
      filters: { is_draft_order: false, created_at: { $gte: since, $lt: until } },
      pagination: { skip, take: ORDER_PAGE, order: { created_at: "ASC" } },
    });
    for (const [id, n] of Object.entries(sumClaimed(data as OrderRow[], wanted))) {
      total[id] = (total[id] ?? 0) + n;
    }
    if (data.length < ORDER_PAGE) return total;
  }
}

const LIST_FIELDS = ["id", "status", "type", "starts_at", "ends_at", "metadata"];

/** Every price list marked as a flash deal (any status, any dates). */
export async function listFlashLists(container: MedusaContainer): Promise<FlashList[]> {
  const lists = await container
    .resolve(Modules.PRICING)
    .listPriceLists({}, { select: LIST_FIELDS, take: null });
  return (lists as FlashList[]).filter(isFlash);
}

/** The products with a price in the list (through the variant ↔ price set link), in a fixed order. */
export async function listProductIds(container: MedusaContainer, listId: string) {
  const prices = await container
    .resolve(Modules.PRICING)
    .listPrices({ price_list_id: [listId] }, { select: ["price_set_id"], take: null });
  const sets = [...new Set(prices.map((p) => p.price_set_id).filter(Boolean))] as string[];
  if (!sets.length) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant_price_set",
    fields: ["variant.product_id"],
    filters: { price_set_id: sets },
  });
  const ids = (data as { variant?: { product_id?: string | null } | null }[]).flatMap((r) =>
    r.variant?.product_id ? [r.variant.product_id] : [],
  );
  return [...new Set(ids)].sort();
}

export type DealProduct = { id: string; quantity: number | null; claimed: number | null };

/**
 * The list's products with the quantity staff entered and the units claimed since the start.
 * `claimed` is a number only next to a quantity (and capped at it); orders are read only then.
 */
export async function dealProducts(
  container: MedusaContainer,
  list: FlashList,
): Promise<DealProduct[]> {
  const ids = await listProductIds(container, list.id);
  const quantities = dealQuantities(list.metadata);
  const counted = ids.filter((id) => quantities[id] !== undefined);
  const claimed =
    counted.length && list.starts_at && list.ends_at
      ? await countClaimed(container, counted, new Date(list.starts_at), new Date(list.ends_at))
      : null;
  return ids.map((id) => {
    const quantity = quantities[id] ?? null;
    return {
      id,
      quantity,
      claimed: quantity === null || !claimed ? null : Math.min(claimed[id] ?? 0, quantity),
    };
  });
}
