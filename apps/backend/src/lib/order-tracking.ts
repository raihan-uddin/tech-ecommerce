import type { MedusaContainer } from "@medusajs/framework/types";
import { normalizeBdMobile, toLatinDigits } from "./bd-mobile";
import { trackingTemplates } from "./couriers";
import { fulfilmentType } from "./email/order-emails";
import { cancelBlock } from "./order-cancel";
import { onlyReplacements, type OrderExchange } from "./order-exchange";
import { FULFILLMENT_FIELDS, shipmentView } from "./shipments";

export type TrackingStatus =
  | "placed"
  | "packed"
  | "ready_for_pickup"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "canceled";

/**
 * Delivery milestones staff set (issue 789), kept in `order.metadata.tracking` with who set them
 * (`packed_by`, `out_for_delivery_by`: staff ids, never shown to customers). `eta` is a Dhaka
 * calendar day, YYYY-MM-DD. An order without them (every older order) reads all three as null.
 */
export type OrderMilestones = {
  packed_at: string | null;
  out_for_delivery_at: string | null;
  eta: string | null;
};

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day "YYYY-MM-DD" (no 2026-02-30). */
export function isCalendarDay(v: unknown): v is string {
  if (typeof v !== "string" || !DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Today in Dhaka, "YYYY-MM-DD". */
export const dhakaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);

/** The milestones of an order, from its metadata; anything malformed reads as not set. */
export function milestonesOf(
  metadata: Record<string, unknown> | null | undefined,
): OrderMilestones {
  const t = metadata?.tracking;
  const m = t && typeof t === "object" && !Array.isArray(t) ? (t as Record<string, unknown>) : {};
  const time = (v: unknown) => (typeof v === "string" && ISO_TIME.test(v) ? v : null);
  return {
    packed_at: time(m.packed_at),
    out_for_delivery_at: time(m.out_for_delivery_at),
    eta: isCalendarDay(m.eta) ? m.eta : null,
  };
}

/** Order fields `trackingView` needs (query.graph on "order"). */
export const TRACKING_FIELDS = [
  "id",
  "display_id",
  "status",
  "metadata",
  "shipping_methods.id",
  "shipping_methods.shipping_option_id",
  ...FULFILLMENT_FIELDS.map((f) => `fulfillments.${f}`),
  // Which parcels are a replacement's (issue 2098).
  "fulfillments.items.line_item_id",
  "fulfillments.items.quantity",
  // `can_cancel` (issue 1554, lib/order-cancel.ts CANCEL_FIELDS).
  "payment_collections.payments.captured_at",
  "payment_collections.payments.canceled_at",
  "payment_collections.payments.captures.id",
];

export type TrackingOrderRow = {
  id: string;
  display_id: number;
  status: string;
  metadata: Record<string, unknown> | null;
  shipping_methods?: { id?: string; shipping_option_id?: string | null }[];
  fulfillments?: Parameters<typeof onlyReplacements>[0][];
  payment_collections?: {
    payments?: { captured_at?: unknown; canceled_at?: unknown; captures?: unknown[] }[];
  }[];
};

/**
 * Status and courier tracking of one order (#624, #341 launch part), with no personal data.
 * Status: canceled → delivered → out_for_delivery → shipped → packed → ready_for_pickup → placed
 * (first that applies; issue 789 added packed and out_for_delivery, from staff milestones). The
 * milestones (`packed_at`, `out_for_delivery_at`, `eta`) are all null on an order without them.
 * `delivered_at` counts every fulfilment, shipped or not: a store pickup is never shipped, staff
 * mark it picked up (#796). `shipments` are only the fulfilments handed to a courier. The parcel of a
 * replacement is not a step of the order's own delivery: `exchangeViews` has it (issue 2098).
 */
export async function trackingView(
  container: MedusaContainer,
  order: TrackingOrderRow,
  exchanges: OrderExchange[] = [],
) {
  const templates = await trackingTemplates(container);
  const views = (order.fulfillments ?? [])
    .filter((f) => !f.canceled_at && !onlyReplacements(f, exchanges))
    .map((f) => shipmentView(f, templates));
  const shipments = views.filter((s) => s.shipped_at);
  const delivered_at =
    views
      .map((s) => s.delivered_at)
      .filter((d): d is string => !!d)
      .sort()
      .at(-1) ?? null;
  // How the order itself is brought: a replacement may come another way.
  const others = new Set(exchanges.flatMap((e) => e.shipping_methods.map((m) => m.id)));
  const fulfilment = await fulfilmentType(container, {
    ...order,
    shipping_methods: order.shipping_methods?.filter((m) => !m.id || !others.has(m.id)),
  });
  const milestones = milestonesOf(order.metadata);
  const status: TrackingStatus =
    order.status === "canceled"
      ? "canceled"
      : delivered_at
        ? "delivered"
        : milestones.out_for_delivery_at
          ? "out_for_delivery"
          : shipments.length
            ? "shipped"
            : milestones.packed_at
              ? "packed"
              : fulfilment === "pickup" && order.metadata?.pickup_ready
                ? "ready_for_pickup"
                : "placed";
  return {
    display_id: order.display_id,
    status,
    fulfilment,
    delivered_at,
    shipments,
    ...milestones,
    /** The customer may still cancel it themselves (issue 1554). */
    can_cancel: cancelBlock(order) === null,
  };
}

/**
 * Shortest tracking number staff may type on a parcel and a guest may look up (issue 1619), so a
 * placeholder like "-" or "NA" cannot stand for many parcels. Pathao and Steadfast numbers are
 * 8 characters or more.
 */
export const TRACKING_NUMBER_MIN = 6;
/**
 * A tracking number staff may save and a guest may look up: printable ASCII without spaces
 * (issue 1710), so what is saved can also be found.
 */
export const TRACKING_NUMBER = new RegExp(`^[\\x21-\\x7e]{${TRACKING_NUMBER_MIN},64}$`);

/**
 * How a tracking number may be stored that a guest typed in other letter case: as typed, in
 * capitals (every courier we book with) or in small letters. A list, so the column's index is used.
 */
export const trackingSpellings = (typed: string) => [
  ...new Set([typed, typed.toUpperCase(), typed.toLowerCase()]),
];

/**
 * Guest lookup input (#710), from a raw body: the order number as a positive integer ("#12",
 * " 012" and Bangla digits are accepted) and the phone as "01XXXXXXXXX". null = cannot match.
 * The rate limit keys and the route both use this, so two spellings share one counter.
 * `trackingNumber` (issue 505) is the courier's number as given, trimmed; it is only used when
 * there is no order number, and only when it matches TRACKING_NUMBER.
 */
export function lookupInput(body: unknown): {
  displayId: number | null;
  trackingNumber: string | null;
  phone: string | null;
} {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const raw =
    typeof b.display_id === "number" || typeof b.display_id === "string"
      ? toLatinDigits(String(b.display_id)).trim().replace(/^#/, "")
      : "";
  const n = /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  const tracking = typeof b.tracking_number === "string" ? b.tracking_number.trim() : "";
  return {
    displayId: n > 0 ? n : null,
    trackingNumber: n === 0 && TRACKING_NUMBER.test(tracking) ? tracking : null,
    phone: typeof b.phone === "string" ? normalizeBdMobile(b.phone.slice(0, 40)) : null,
  };
}
