import type { HttpTypes } from "@medusajs/types";

// Order rules for the account pages (#221, #238), pure: the status a customer sees, the list's
// tabs, search and pages, and the shipment timeline. No Medusa calls here.

/** What the customer sees. Launch has no returns, so there is no return status. */
export type OrderStatus = "processing" | "ready_for_pickup" | "shipped" | "delivered" | "cancelled";

export const ORDER_TABS = ["all", "processing", "shipped", "delivered", "cancelled"] as const;
export type OrderTab = (typeof ORDER_TABS)[number];
export const ORDERS_PER_PAGE = 10;

type StatusSource = {
  status?: string | null;
  fulfillment_status?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Same order of checks as the backend's tracking route (GET /store/orders/:id/tracking):
 * cancelled, delivered, shipped, ready for pickup, else processing. `metadata.pickup_ready` is one
 * of the two metadata keys the Store API lets customers see.
 */
export function orderStatus(o: StatusSource): OrderStatus {
  if (o.status === "canceled") return "cancelled";
  const f = o.fulfillment_status;
  if (f === "delivered" || f === "partially_delivered") return "delivered";
  if (f === "shipped" || f === "partially_shipped") return "shipped";
  return o.metadata?.pickup_ready ? "ready_for_pickup" : "processing";
}

/** "Ready for pickup" sits under the Processing tab. */
export const tabOf = (s: OrderStatus): Exclude<OrderTab, "all"> =>
  s === "ready_for_pickup" ? "processing" : s;

/** Still on its way to the customer (dashboard "In progress"). */
export const isActive = (s: OrderStatus) => s !== "delivered" && s !== "cancelled";

export interface OrderRow {
  id: string;
  displayId: number;
  placedAt: string;
  status: OrderStatus;
  total: number;
  /** Units, not lines. */
  itemCount: number;
  titles: string[];
  thumbnail?: string;
}

export function toOrderRow(o: HttpTypes.StoreOrder): OrderRow {
  const items = o.items ?? [];
  const thumbnail = items.find((i) => i.thumbnail)?.thumbnail;
  return {
    id: o.id,
    displayId: o.display_id ?? 0,
    placedAt: String(o.created_at),
    status: orderStatus(o),
    total: o.total,
    itemCount: items.reduce((n, i) => n + i.quantity, 0),
    titles: items.map((i) => i.product_title ?? i.title),
    ...(thumbnail ? { thumbnail } : {}),
  };
}

export const parseTab = (v: unknown): OrderTab =>
  ORDER_TABS.includes(v as OrderTab) ? (v as OrderTab) : "all";

/** Search text as typed: trimmed, without the "#" of an order number, at most 60 characters. */
export const parseQuery = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/^#/, "").slice(0, 60) : "";

export interface OrderPage {
  rows: OrderRow[];
  /** Per tab, for all of the customer's orders (not narrowed by the search). */
  counts: Record<OrderTab, number>;
  /** Orders matching the tab and the search. */
  matches: number;
  page: number;
  totalPages: number;
}

/** One page of the list: by tab, by order number or product name, 10 per page. */
export function pageOrders(
  all: OrderRow[],
  { tab, q, page }: { tab: OrderTab; q: string; page: number },
): OrderPage {
  const counts = Object.fromEntries(ORDER_TABS.map((t) => [t, 0])) as Record<OrderTab, number>;
  counts.all = all.length;
  for (const o of all) counts[tabOf(o.status)]++;
  const needle = q.toLowerCase();
  const hits = all.filter(
    (o) =>
      (tab === "all" || tabOf(o.status) === tab) &&
      (!needle ||
        String(o.displayId).includes(needle) ||
        o.titles.some((t) => t.toLowerCase().includes(needle))),
  );
  const totalPages = Math.max(1, Math.ceil(hits.length / ORDERS_PER_PAGE));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages);
  return {
    rows: hits.slice((current - 1) * ORDERS_PER_PAGE, current * ORDERS_PER_PAGE),
    counts,
    matches: hits.length,
    page: current,
    totalPages,
  };
}

/** One shipment as the tracking route returns it (apps/backend src/lib/shipments.ts). */
export interface Shipment {
  courier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
}

/** `order` in the answer of GET /store/orders/:id/tracking (#624). */
export interface Tracking {
  id: string;
  display_id: number;
  status: "placed" | "ready_for_pickup" | "shipped" | "delivered" | "canceled";
  fulfilment: "delivery" | "pickup";
  shipments: Shipment[];
}

export const trackingStatus = (t: Pick<Tracking, "status">): OrderStatus =>
  t.status === "canceled" ? "cancelled" : t.status === "placed" ? "processing" : t.status;

export interface TimelineStep {
  key: "placed" | "ready" | "shipped" | "delivered" | "collected";
  /** ISO time, when the backend has one. */
  at: string | null;
  done: boolean;
}

const first = (dates: (string | null)[]) => dates.filter((d): d is string => !!d).sort()[0] ?? null;
const last = (dates: (string | null)[]) =>
  dates
    .filter((d): d is string => !!d)
    .sort()
    .at(-1) ?? null;

/**
 * Shipment timeline from what the backend records at launch (manual courier booking): placed,
 * handed to the courier, delivered; for store pickup: placed, ready, collected.
 */
export function timeline(
  t: Tracking,
  placedAt: string,
  pickupReadyAt: string | null,
): TimelineStep[] {
  const delivered = t.status === "delivered";
  const deliveredAt = last(t.shipments.map((s) => s.delivered_at));
  const placed: TimelineStep = { key: "placed", at: placedAt, done: true };
  if (t.fulfilment === "pickup") {
    return [
      placed,
      { key: "ready", at: pickupReadyAt, done: delivered || t.status === "ready_for_pickup" },
      { key: "collected", at: deliveredAt, done: delivered },
    ];
  }
  return [
    placed,
    {
      key: "shipped",
      at: first(t.shipments.map((s) => s.shipped_at)),
      done: t.shipments.length > 0,
    },
    { key: "delivered", at: deliveredAt, done: delivered },
  ];
}

/** "Dec 3, 9:05 AM" in Dhaka time; Bangla month names on bn, Latin digits on both (HANDOFF §2). */
export function formatDateTime(date: string, locale: "en" | "bn"): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-BD", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  }).format(new Date(date));
}

/** Dashboard progress bar: filled segments out of PROGRESS_STEPS. */
export const PROGRESS_STEPS = 3;
export const progressOf = (s: OrderStatus) =>
  s === "delivered" ? 3 : s === "shipped" || s === "ready_for_pickup" ? 2 : 1;
