import type { HttpTypes } from "@medusajs/types";
import { formatDate, normalizeBdMobile, toLatinDigits } from "@technova/ui";
import { withoutPaymentFee } from "@technova/clients/payment-fee";
import { onlinePaymentCode, SHOWROOM_PROVIDER } from "./checkout.ts";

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

/** How the order was paid, from the provider on the order. Null when the list has none. */
export type OrderPay = "cod" | "showroom" | "online";

export interface OrderLine {
  variantId: string;
  quantity: number;
}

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
  /** Lines that can be added to the cart again. */
  lines: OrderLine[];
  pay: OrderPay | null;
}

export function orderPay(o: {
  payment_collections?:
    | {
        payments?: { provider_id?: string | null }[] | null;
        payment_sessions?: { provider_id?: string | null }[] | null;
      }[]
    | null;
}): OrderPay | null {
  const ids: string[] = [];
  for (const collection of o.payment_collections ?? []) {
    for (const payment of collection.payments ?? []) {
      if (payment.provider_id) ids.push(payment.provider_id);
    }
    for (const session of collection.payment_sessions ?? []) {
      if (session.provider_id) ids.push(session.provider_id);
    }
  }
  if (!ids.length) return null;
  if (ids.some((id) => onlinePaymentCode(id))) return "online";
  if (ids.includes(SHOWROOM_PROVIDER)) return "showroom";
  return "cod";
}

/** Second control on an order row: Track, Invoice, or Buy again. */
export function listAction(status: OrderStatus): "track" | "invoice" | "again" | null {
  if (status === "shipped") return "track";
  if (status === "delivered") return "again";
  // No invoice for an order that was never fulfilled (lead, #992 review).
  if (status === "cancelled") return null;
  return "invoice";
}

const MAX_LINE_QUANTITY = 999;

/**
 * The lines a "Buy again" form asks for: the order's own variant ids (pattern-checked; anything
 * else is dropped, never guessed) with their quantities, clamped to 1..999 (1 when unreadable).
 */
export function buyAgainLines(
  ids: readonly unknown[],
  quantities: readonly unknown[],
): { variant_id: string; quantity: number }[] {
  const out: { variant_id: string; quantity: number }[] = [];
  ids.forEach((id, i) => {
    if (typeof id !== "string" || !/^[\w-]{1,80}$/.test(id)) return;
    const raw = Number(quantities[i] ?? 1);
    const quantity = Number.isInteger(raw) && raw >= 1 ? Math.min(raw, MAX_LINE_QUANTITY) : 1;
    out.push({ variant_id: id, quantity });
  });
  return out;
}

/** "1 Dec 2026" in Dhaka. Bangla month names on bn, Latin digits on both. */
export function formatOrderDate(date: string, locale: "en" | "bn"): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date(date));
}

export function toOrderRow(o: HttpTypes.StoreOrder): OrderRow {
  // The online-payment fee line (issue 494) is no product.
  const { items } = withoutPaymentFee(o.items);
  const thumbnail = items.find((i) => i.thumbnail)?.thumbnail;
  const lines = items.flatMap((item) =>
    item.variant_id ? [{ variantId: item.variant_id, quantity: item.quantity }] : [],
  );
  return {
    id: o.id,
    displayId: o.display_id ?? 0,
    placedAt: String(o.created_at),
    status: orderStatus(o),
    total: o.total,
    itemCount: items.reduce((n, i) => n + i.quantity, 0),
    titles: items.map((i) => i.product_title ?? i.title),
    lines,
    pay: orderPay(o),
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
  // An order number typed in Bangla digits finds the order too (issue 2113).
  const plain = (s: string) => toLatinDigits(s).toLowerCase();
  const needle = plain(q);
  const hits = all.filter(
    (o) =>
      (tab === "all" || tabOf(o.status) === tab) &&
      (!needle ||
        String(o.displayId).includes(needle) ||
        o.titles.some((t) => plain(t).includes(needle))),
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
  /** The shop's own people bring it: no courier to name and no tracking number (issue 483). */
  own_delivery?: boolean;
  shipped_at: string | null;
  delivered_at: string | null;
  /** Last status from the courier's API and when it changed; null for a parcel booked by hand. */
  courier_status?: string | null;
  courier_status_at?: string | null;
  /** What our own team entered for the customer, oldest first (issue 483). */
  events?: { status: string | null; at: string; branch: string | null; note: string | null }[];
}

/** What staff can enter about a parcel (apps/backend src/modules/shipping). */
export const PARCEL_EVENT_STATUSES = ["at_hub", "out_for_delivery", "failed_attempt"] as const;

/** A parcel's events to show, newest first; one the page has no words for is left out. */
export function parcelEventsOf(s: Pick<Shipment, "events">) {
  return (s.events ?? [])
    .map((e) => ({ ...e, status: PARCEL_EVENT_STATUSES.find((k) => k === e.status) ?? null }))
    .filter((e) => (e.status || e.note) && !Number.isNaN(Date.parse(e.at)))
    .reverse();
}

/** The backend's closed status list (apps/backend src/lib/courier-api/provider.ts). */
export const COURIER_STATUSES = [
  "packed",
  "handed_to_courier",
  "in_transit",
  "at_hub",
  "out_for_delivery",
  "delivered",
  "failed_attempt",
  "returning",
  "returned",
  "cancelled",
] as const;
export type CourierStatus = (typeof COURIER_STATUSES)[number];

/**
 * What the courier last reported for a parcel (issue 1619): the status as a message key under
 * `account.courierStatus`, and its time when readable. Null when there is none (booked by hand)
 * or the status is one this storefront has no wording for: the page then shows nothing extra.
 */
export function courierStatusOf(
  s: Pick<Shipment, "courier_status" | "courier_status_at">,
): { status: CourierStatus; at: string | null } | null {
  const status = COURIER_STATUSES.find((k) => k === s.courier_status);
  if (!status) return null;
  const at = s.courier_status_at;
  return { status, at: at && !Number.isNaN(Date.parse(at)) ? at : null };
}

/** `order` in the answer of GET /store/orders/:id/tracking (#624). */
export interface Tracking {
  id: string;
  display_id: number;
  status:
    | "placed"
    | "packed"
    | "ready_for_pickup"
    | "shipped"
    | "out_for_delivery"
    | "delivered"
    | "canceled";
  fulfilment: "delivery" | "pickup";
  /** Latest delivery or pickup time of any fulfilment; a pickup has no shipment. */
  delivered_at: string | null;
  shipments: Shipment[];
  /**
   * When the order was packed and the estimated delivery day (YYYY-MM-DD, Dhaka), as staff set
   * them (issue 789), and since when it is out for delivery, which the backend works out from its
   * parcels (issue 483). Null (or missing) on an order without them.
   */
  packed_at?: string | null;
  out_for_delivery_at?: string | null;
  eta?: string | null;
  /** The last parcel came back or is lost, and no other one is packed yet (issue 1965). */
  parcel_did_not_arrive?: boolean;
  /** The customer may still cancel it themselves: not packed yet (issue 1554). */
  can_cancel?: boolean;
  /** How its returns stand, newest first (issue 230). */
  returns?: OrderReturn[];
  /** Its accepted exchanges, newest first (issue 2098). */
  exchanges?: Exchange[];
  /** With an exchange, when the shop's records are certain; never for a guest. */
  money?: ExchangeMoney | null;
}

/** What is paid and still to pay; `to_return`: products in the total that are to come back. */
export interface ExchangeMoney {
  to_return: number;
  paid: number;
  due: number;
}

/** One exchange of an order; `item_id` and `title` only for the signed-in customer. */
export interface Exchange {
  /** A claim: the shop replaces a faulty product. */
  type: "exchange" | "claim";
  begun_at: string;
  replacement: { item_id?: string; title?: string; quantity: number }[];
  to_return: { item_id?: string; title?: string; quantity: number; received: number }[];
  /** The replacement's parcels on their way, delivered or collected. */
  parcels: Shipment[];
  /** Units that are in none of them yet. */
  waiting: number;
  pickup: boolean;
  pickup_ready: boolean;
}

/** The text of a replacement's parcel, as a key under `exchange.parcel`. */
export const parcelText = (p: Shipment) =>
  p.delivered_at
    ? p.shipped_at
      ? "delivered"
      : "collected"
    : p.own_delivery
      ? "ownDelivery"
      : "courier";

/** What an order line is in the order's exchanges: a replacement, or with units still to return. */
export const lineInExchanges = (id: string, exchanges: Exchange[] = []) => ({
  replacement: exchanges.some((e) => e.replacement.some((i) => i.item_id === id)),
  toReturn: exchanges
    .flatMap((e) => e.to_return)
    .filter((i) => i.item_id === id)
    .reduce((n, i) => n + Math.max(0, i.quantity - i.received), 0),
});

const RETURN_STATES = [
  "asked",
  "accepted",
  "received",
  "refund_noted",
  "finished",
  "declined",
  "closed",
] as const;

/** One return of an order: its state and the day it was begun (docs/architecture/tracking-feed.md). */
export interface OrderReturn {
  state: (typeof RETURN_STATES)[number];
  begun_at: string;
  /** Why staff declined or closed it, in their words (issue 1835). */
  message?: string;
}

/** The returns to show; a state this build has no text for is left out. */
export const orderReturns = (t: Pick<Tracking, "returns">): OrderReturn[] =>
  (t.returns ?? []).filter((r) => RETURN_STATES.includes(r.state));

/** The "returnRequest" messages ReturnStates needs. */
export const RETURN_STATE_MESSAGE_KEYS = ["begun", "state", "message"] as const;

/**
 * The badge, tab and progress status. Packed is still being prepared and out for delivery is on
 * its way with the courier, so neither adds a status name (the timeline shows those steps).
 */
export const trackingStatus = (t: Pick<Tracking, "status">): OrderStatus =>
  t.status === "canceled"
    ? "cancelled"
    : t.status === "placed" || t.status === "packed"
      ? "processing"
      : t.status === "out_for_delivery"
        ? "shipped"
        : t.status;

export interface TimelineStep {
  key:
    | "placed"
    | "packed"
    | "ready"
    | "shipped"
    | "sent"
    | "out_for_delivery"
    | "delivered"
    | "collected";
  /** ISO time, when the backend has one. */
  at: string | null;
  done: boolean;
}

const first = (dates: (string | null)[]) => dates.filter((d): d is string => !!d).sort()[0] ?? null;

/**
 * Warranty months on an order line, from the product (`metadata.warranty`, same rule as the
 * catalogue), which the store order endpoint returns under `items.variant.product` by default.
 * Lines that do not carry the product have none: the page must not invent a term.
 */
export function lineWarrantyMonths(item: {
  variant?: { product?: { metadata?: Record<string, unknown> | null } | null } | null;
}): number | null {
  const months = item.variant?.product?.metadata?.warranty;
  return typeof months === "number" && Number.isFinite(months) && months > 0 ? months : null;
}

/**
 * The coupon on a placed order (issues 912, 917), read like the cart's (lib/cart-view.ts): what
 * promotions took off the items (`item_discount_total`, 0 when none) and the code the shopper
 * typed, if any. Both come from ORDER_FIELDS (lib/order.ts); `item_total` is after the discount.
 */
export function orderDiscount(o: {
  item_discount_total?: number | null;
  promotions?: { code?: string | null; is_automatic?: boolean | null }[] | null;
}): { discount: number; coupon?: string } {
  const coupon = o.promotions?.find((p) => p.code && !p.is_automatic)?.code;
  return { discount: o.item_discount_total ?? 0, ...(coupon ? { coupon } : {}) };
}

/**
 * Shipment timeline from what the backend records: placed, handed to the courier, delivered; for
 * store pickup: placed, ready, collected. Packed and out for delivery (issue 789) are added only
 * once staff set them, so an order without them shows exactly the three steps it always did.
 */
export function timeline(
  t: Omit<Tracking, "id">,
  placedAt: string,
  pickupReadyAt: string | null,
): TimelineStep[] {
  const delivered = t.status === "delivered";
  const placed: TimelineStep = { key: "placed", at: placedAt, done: true };
  if (t.fulfilment === "pickup") {
    return [
      placed,
      { key: "ready", at: pickupReadyAt, done: delivered || t.status === "ready_for_pickup" },
      { key: "collected", at: t.delivered_at, done: delivered },
    ];
  }
  const packed = t.packed_at ?? null;
  const out = t.out_for_delivery_at ?? null;
  return [
    placed,
    ...(packed ? [{ key: "packed", at: packed, done: true } as const] : []),
    {
      // "Handed to courier" only once a courier has it: the shop's own people may bring it.
      key: t.shipments.some((s) => !s.own_delivery) ? "shipped" : "sent",
      at: first(t.shipments.map((s) => s.shipped_at)),
      // Marked delivered without a parcel (issue 2106): it was sent all the same.
      done: t.shipments.length > 0 || !!out || delivered,
    },
    ...(out ? [{ key: "out_for_delivery", at: out, done: true } as const] : []),
    { key: "delivered", at: t.delivered_at, done: delivered },
  ];
}

/**
 * The estimated delivery day (issue 789) as the page shows it, "24 December 2026" in the page's
 * language with Latin digits; null when none is set, the order is delivered or cancelled, or it is
 * a pickup. Read at noon in Dhaka so no time zone moves it to another day.
 */
export function etaDate(
  t: Pick<Tracking, "status" | "fulfilment" | "eta">,
  locale: "en" | "bn",
): string | null {
  const eta = t.eta ?? null;
  if (!eta || !/^\d{4}-\d{2}-\d{2}$/.test(eta)) return null;
  if (t.fulfilment === "pickup" || t.status === "delivered" || t.status === "canceled") return null;
  return formatDate(`${eta}T12:00:00+06:00`, locale);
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

/**
 * Dashboard progress bar: five visual segments. The API records three states
 * (preparing, handed over, delivered). They fill 2, 4 and 5. No extra status names.
 */
export const PROGRESS_STEPS = 5;
export const progressOf = (s: OrderStatus) =>
  s === "delivered"
    ? 5
    : s === "shipped" || s === "ready_for_pickup"
      ? 4
      : s === "cancelled"
        ? 0
        : 2;

/** `order` in the answer of POST /store/orders/lookup (#710): tracking, no personal data. */
export interface GuestTracking extends Omit<Tracking, "id"> {
  placed_at: string;
  pickup_ready_at: string | null;
  /** While it can be cancelled (issue 1554): the order id and a 30-minute cancel token. */
  cancel?: { order_id: string; token: string } | null;
}

/** The "account" messages the guest lookup result needs (TrackingTimeline + its heading). */
export const TRACKING_MESSAGE_KEYS = [
  "orderTitle",
  "status",
  "cancelledNotice",
  "step",
  "pending",
  "done",
  "shipments",
  "tracking",
  "courier",
  "ownDelivery",
  "trackingNumber",
  "trackOnCourier",
  "courierStatusLine",
  "courierStatusAt",
  "courierStatus",
  "teamUpdates",
  "parcelEvent",
  "newTab",
  "noShipmentYet",
  "parcelDidNotArrive",
  "pickupNote",
  "eta",
] as const;

/** "Order number" field of the guest lookup: digits only ("#12" and Bangla digits accepted). */
export function parseOrderNumber(v: string): string | null {
  const s = toLatinDigits(v).trim().replace(/^#/, "");
  return /^\d{1,9}$/.test(s) && Number(s) > 0 ? String(Number(s)) : null;
}

/** How the guest looks the order up: its number, or a parcel's courier tracking number. */
export type LookupBy = "order" | "tracking";

/** Same limits as the backend's lookup (apps/backend src/lib/order-tracking.ts). */
export const TRACKING_NUMBER_MIN = 6;
export const TRACKING_NUMBER_MAX = 64;

export type LookupErrors = Partial<
  Record<"display_id" | "tracking_number" | "phone", "required" | "invalid">
>;

/**
 * The guest lookup form: the mobile number given at checkout + the order number, or the
 * courier's tracking number when the form's `by` field says "tracking" (issue 1619). The
 * tracking number goes as typed, trimmed: the backend matches it exactly.
 */
export function parseLookup(form: FormData):
  | {
      ok: true;
      value: { display_id: string; phone: string } | { tracking_number: string; phone: string };
    }
  | { ok: false; errors: LookupErrors } {
  const text = (k: string, max = 40) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  const errors: LookupErrors = {};
  const phone = normalizeBdMobile(text("phone"));
  let number: { display_id: string } | { tracking_number: string } | null = null;
  if (form.get("by") === "tracking") {
    const typed = text("tracking_number", TRACKING_NUMBER_MAX + 1);
    if (!typed) errors.tracking_number = "required";
    else if (typed.length < TRACKING_NUMBER_MIN || typed.length > TRACKING_NUMBER_MAX)
      errors.tracking_number = "invalid";
    else number = { tracking_number: typed };
  } else {
    const display_id = parseOrderNumber(text("display_id"));
    if (!text("display_id")) errors.display_id = "required";
    else if (!display_id) errors.display_id = "invalid";
    else number = { display_id };
  }
  if (!text("phone")) errors.phone = "required";
  else if (!phone) errors.phone = "invalid";
  return number && phone ? { ok: true, value: { ...number, phone } } : { ok: false, errors };
}
