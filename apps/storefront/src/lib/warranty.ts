import { lineWarrantyMonths } from "./orders.ts";

// "My products under warranty" (issue 925, owner 21 Dec: F-34 252:54386 without claims or serial
// numbers). Each product of a delivered order that carries a warranty (`metadata.warranty`
// months) is covered from the day it was delivered, a Dhaka calendar day, for that many months.

/** Under this many days left, the row says "Expires in N days" (F-34's amber row). */
export const SOON_DAYS = 60;

const DAY_MS = 86_400_000;

/** The calendar day of `at` in Dhaka, "YYYY-MM-DD". */
export function dhakaDay(at: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Dhaka",
  }).format(new Date(at));
}

const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const utc = (day: string) => {
  const [y, m, d] = parts(day);
  return Date.UTC(y, m - 1, d);
};

/** `day` plus whole calendar months; a day the month lacks becomes its last (31 Jan + 1 → 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = parts(day);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** The last day of cover: the delivery day in Dhaka plus the warranty months. */
export const warrantyEnd = (deliveredAt: string, months: number) =>
  addMonths(dhakaDay(deliveredAt), months);

const dayFormat = (locale: "en" | "bn", month: boolean) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    ...(month ? {} : { day: "numeric" }),
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** A "YYYY-MM-DD" day as "3 Dec 2028", or "Dec 2028" with `month` (F-34); Latin digits on bn. */
export const formatDay = (day: string, locale: "en" | "bn", month = false) =>
  dayFormat(locale, month).format(new Date(utc(day)));

/** Whole days from today in Dhaka to `end`: 0 on the last day, negative once it has passed. */
export const daysUntil = (end: string, now: Date) =>
  Math.round((utc(end) - utc(dhakaDay(now))) / DAY_MS);

/** Whole calendar months from today in Dhaka until `end` (0 when less than one is left). */
export function monthsUntil(end: string, now: Date): number {
  const today = dhakaDay(now);
  const [ty, tm] = parts(today);
  const [ey, em] = parts(end);
  let months = (ey - ty) * 12 + (em - tm);
  while (months > 0 && addMonths(today, months) > end) months--;
  return Math.max(0, months);
}

export type WarrantyState =
  { kind: "active"; months: number } | { kind: "soon"; days: number } | { kind: "expired" };

export function warrantyState(end: string, now: Date): WarrantyState {
  const days = daysUntil(end, now);
  if (days < 0) return { kind: "expired" };
  if (days < SOON_DAYS) return { kind: "soon", days };
  return { kind: "active", months: monthsUntil(end, now) };
}

type Fulfillment = { delivered_at?: string | Date | null; canceled_at?: string | Date | null };

/**
 * When the order was delivered: the earliest delivery of a fulfilment that was not cancelled
 * (store pickups count once collected), null while nothing has arrived. The Store API does not
 * say which items each fulfilment held, so an order delivered in parts counts from its first
 * delivery: never later than the real day.
 */
export function deliveredAt(fulfillments: readonly Fulfillment[] | null | undefined) {
  const days = (fulfillments ?? [])
    .filter((f) => f.delivered_at && !f.canceled_at)
    .map((f) => new Date(f.delivered_at!).toISOString())
    .sort();
  return days[0] ?? null;
}

type Item = {
  id: string;
  product_id?: string | null;
  title?: string | null;
  product_title?: string | null;
  product_handle?: string | null;
  quantity?: number;
  detail?: { delivered_quantity?: number | null } | null;
  /** How the line was sold (our backend adds it to order lines, issue 840). */
  sale_unit?: { sold_by?: string } | null;
};

export interface WarrantyOrder {
  id: string;
  display_id?: number | null;
  fulfillments?: readonly Fulfillment[] | null;
  items?: readonly Item[] | null;
}

export interface WarrantyRow {
  id: string;
  title: string;
  handle: string | null;
  orderId: string;
  displayId: number;
  /** Pieces delivered; 1 for a line sold by the metre (its quantity is a length). */
  quantity: number;
  months: number;
  deliveredAt: string;
  /** Last day of cover, "YYYY-MM-DD" (Dhaka). */
  end: string;
}

/** The products of these orders, once each: what to read the warranty months of. */
export const productIds = (orders: readonly WarrantyOrder[]) => [
  ...new Set(
    orders.flatMap((o) => (o.items ?? []).flatMap((i) => (i.product_id ? [i.product_id] : []))),
  ),
];

/** Product ids per products read: more in one query string passes the 16 KB header limit. */
export const PRODUCT_CHUNK = 100;

/** The ids sorted (stable cache keys), in reads of at most `size`. */
export function idChunks(ids: readonly string[], size = PRODUCT_CHUNK): string[][] {
  const sorted = [...ids].sort();
  const chunks: string[][] = [];
  for (let i = 0; i < sorted.length; i += size) chunks.push(sorted.slice(i, i + size));
  return chunks;
}

/** Warranty months per product id, by the catalogue's rule (`metadata.warranty`, lib/orders.ts). */
export function monthsByProduct(
  products: readonly { id: string; metadata?: Record<string, unknown> | null }[],
): Map<string, number> {
  return new Map(
    products.flatMap((p) => {
      const months = lineWarrantyMonths({ variant: { product: p } });
      return months ? [[p.id, months] as const] : [];
    }),
  );
}

/**
 * The order's products under a warranty: those with warranty months, once delivered. An item
 * with `detail.delivered_quantity` 0 has not arrived yet (an order delivered in parts).
 */
export function warrantyRows(
  order: WarrantyOrder,
  months: ReadonlyMap<string, number>,
): WarrantyRow[] {
  const at = deliveredAt(order.fulfillments);
  if (!at) return [];
  return (order.items ?? []).flatMap((item) => {
    const term = item.product_id ? months.get(item.product_id) : undefined;
    const delivered = item.detail?.delivered_quantity ?? item.quantity ?? 1;
    if (!term || delivered <= 0) return [];
    return [
      {
        id: item.id,
        title: item.product_title ?? item.title ?? "",
        handle: item.product_handle ?? null,
        orderId: order.id,
        displayId: order.display_id ?? 0,
        quantity: item.sale_unit?.sold_by === "metre" ? 1 : delivered,
        months: term,
        deliveredAt: at,
        end: warrantyEnd(at, term),
      },
    ];
  });
}

/**
 * Every order's rows. An order that cannot be read (an unreadable date, say) is logged and
 * leaves out only its own rows.
 */
export function rowsOf(
  orders: readonly WarrantyOrder[],
  months: ReadonlyMap<string, number>,
): WarrantyRow[] {
  return orders.flatMap((order) => {
    try {
      return warrantyRows(order, months);
    } catch (err) {
      console.error(`warranty: order ${order.id} skipped`, err);
      return [];
    }
  });
}

/** Still covered first, the soonest to end on top; then the expired, the latest to end first. */
export function sortRows(rows: readonly WarrantyRow[], now: Date): WarrantyRow[] {
  const today = dhakaDay(now);
  return [...rows].sort((a, b) => {
    const aLive = a.end >= today;
    const bLive = b.end >= today;
    if (aLive !== bLive) return aLive ? -1 : 1;
    return aLive ? a.end.localeCompare(b.end) : b.end.localeCompare(a.end);
  });
}
