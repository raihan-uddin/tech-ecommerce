import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  carriedBy,
  deliveredCod,
  inShop,
  PARCEL_COD_FIELDS,
  parcelCod,
  parcelOf,
  pendingOf,
  withCashAnswers,
  type FulfilmentRow,
  type OrderRow,
} from "./courier-api/booking";
import type { CourierStatus } from "./courier-api/provider";
import { courierName, trackingTemplates } from "./couriers";
import { isFailedAttempt } from "./email/delivery-status-emails";
import { dhakaDay, NO_COURIER } from "./order-queue";
import { notArrivedOf, type NotArrivedMark } from "./not-arrived";
import { currentEventsOf, parcelStatus, type CurrentEvents } from "./parcel-status";
import { STORE_PICKUP } from "./seed-store";
import { FULFILLMENT_FIELDS, shipmentView } from "./shipments";

/**
 * Shipments (#492): every packed parcel to deliver, booked by API or sent by hand. Like the order
 * queue it reads the newest SHIPMENTS_CAP parcels of the date range and filters and counts them
 * here, because the courier's status lives in the fulfilment's metadata.
 */
export const SHIPMENTS_CAP = 1000;

/**
 * Where a parcel stands. `waiting`: packed, with no courier yet. `on_hold`: the courier holds it;
 * `failed`: an attempt at the customer's door failed (the rule of the "delivery failed" email).
 * `returning`: coming back, back in the shop, lost, or cancelled at the courier after it left. Cancelled
 * before that, it is as never booked (`inShop`).
 */
export const SHIPMENT_GROUPS = [
  "waiting",
  "booked",
  "on_the_way",
  "on_hold",
  "failed",
  "returning",
  "delivered",
] as const;
export type ShipmentGroup = (typeof SHIPMENT_GROUPS)[number];
export const SHIPMENT_TABS = ["all", ...SHIPMENT_GROUPS] as const;
export type ShipmentTab = (typeof SHIPMENT_TABS)[number];

export type ShipmentRow = {
  /** The fulfilment's id. */
  id: string;
  order_id: string;
  display_id: number;
  /** Parcel `n` of the order's `count`. */
  parcel: { n: number; count: number };
  packed_at: string;
  /** Marked as sent, or booked by API; null while it waits, or when staff marked it delivered only. */
  sent_at: string | null;
  delivered_at: string | null;
  updated_at: string;
  customer: string | null;
  phone: string | null;
  area: string | null;
  courier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  group: ShipmentGroup;
  /** The store's status, and the courier's own word for it (parcels booked by API). */
  status: CourierStatus | null;
  raw_status: string | null;
  /** It left and no courier API reports on it: staff keep its status. */
  by_hand: boolean;
  /** A courier's API reports on it: only its newest status is kept. */
  by_api: boolean;
  /** The shop's own people bring it (issue 483): no courier has it, and it has no number. */
  own_delivery: boolean;
  /** Who brings an own delivery, when staff wrote it down. For staff only. */
  carried_by: string | null;
  /** Booked on the courier's test server: no real parcel. */
  sandbox: boolean;
  /** A booking got no clear answer: the courier may have the parcel already. */
  booking_unclear: boolean;
  /**
   * Its booking was cancelled at the courier and, as far as we know, the courier never picked it
   * up: nothing the courier did (issue 581). Also when the status before the cancel is not known.
   */
  booking_cancelled: boolean;
  /** Staff said that it came back or is lost (issue 1965). */
  not_arrived: NotArrivedMark["result"] | null;
  /** Not with a courier yet, so it can be booked. */
  bookable: boolean;
  /**
   * Whole taka to collect (`parcelCod`), or for a delivered parcel the cash not recorded yet
   * (`deliveredCod`). null = not certain, or a test booking.
   */
  cod_amount: number | null;
};

type At = string | Date | null;
type ParcelRow = FulfilmentRow & {
  shipped_at?: At;
  delivered_at?: At;
  canceled_at?: At;
  labels?: { tracking_number?: string | null; tracking_url?: string | null }[];
};
export type ShipmentOrder = Omit<OrderRow, "fulfillments"> & {
  fulfillments?: ParcelRow[];
  metadata?: Record<string, unknown> | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
};

const ORDER_FIELDS = [
  ...PARCEL_COD_FIELDS,
  ...FULFILLMENT_FIELDS.map((f) => `fulfillments.${f}`),
  "display_id",
  "metadata",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.phone",
  "shipping_address.city",
  "shipping_methods.shipping_option_id",
];

const GROUP: Record<CourierStatus, ShipmentGroup> = {
  packed: "booked",
  handed_to_courier: "on_the_way",
  in_transit: "on_the_way",
  at_hub: "on_the_way",
  out_for_delivery: "on_the_way",
  delivered: "delivered",
  failed_attempt: "on_hold", // `failed` when the courier or our staff say so, below
  returning: "returning",
  returned: "returning",
  cancelled: "returning",
};

const iso = (at: At | undefined) => (at ? new Date(at).toISOString() : null);

/** The order's cash is with one parcel; the others say what they were sent out with. */
function cashOf(order: ShipmentOrder, f: ParcelRow): number | null {
  const got = f.delivered_at ? deliveredCod(order) : null;
  return got?.parcel.id === f.id ? got.amount : parcelCod(order, f);
}

/** One row of the screen for a parcel of an order. */
export function toShipment(
  order: ShipmentOrder,
  parcel: ParcelRow,
  templates: Record<string, string>,
  events: CurrentEvents,
): ShipmentRow {
  // A booking that was cancelled before the parcel left says nothing about it any more.
  const f = inShop(parcel) as ParcelRow;
  const a = order.shipping_address ?? {};
  const booking = carriedBy(f);
  const view = shipmentView(f, templates);
  const { n, count } = parcelOf(order, f);
  const carrier = view.own_delivery && f.metadata?.carried_by;
  const now = parcelStatus(order, f, events);
  const status = now?.status ?? null;
  const raw = booking?.raw_status ?? null;
  const not_arrived = notArrivedOf(f)?.result ?? null;
  const group = not_arrived
    ? "returning"
    : !status
      ? "waiting"
      : status === "failed_attempt" && (!booking || isFailedAttempt(raw))
        ? "failed"
        : GROUP[status];
  // A parcel staff put back in the stock after the cancel "came back" too, but "lost" is their word
  // that it did leave.
  const booking_cancelled =
    group === "returning" &&
    not_arrived !== "lost" &&
    booking?.status === "cancelled" &&
    (booking.cancelled_from ?? "packed") === "packed";
  const times = [f.created_at, f.shipped_at, f.delivered_at, f.canceled_at, now?.at]
    .map((t) => (t ? +new Date(t) : NaN))
    .filter((t) => !Number.isNaN(t));
  return {
    id: f.id,
    order_id: order.id,
    display_id: order.display_id,
    parcel: { n, count },
    packed_at: new Date(f.created_at).toISOString(),
    sent_at: iso(f.shipped_at),
    delivered_at: iso(f.delivered_at),
    updated_at: new Date(Math.max(...times)).toISOString(),
    customer: [a.first_name, a.last_name].filter(Boolean).join(" ") || null,
    phone: a.phone || null,
    area: a.city || null,
    courier: courierName(booking?.courier) ?? view.courier,
    tracking_number: booking?.tracking_number ?? view.tracking_number,
    tracking_url: view.tracking_url,
    group,
    status,
    booking_cancelled,
    not_arrived,
    raw_status: raw,
    by_hand: !booking && !!f.shipped_at,
    by_api: !!booking,
    own_delivery: view.own_delivery,
    carried_by: carrier && typeof carrier === "string" ? carrier : null,
    sandbox: !!booking?.sandbox,
    booking_unclear: !booking && !f.shipped_at && !!pendingOf(f),
    bookable: !f.shipped_at && !f.delivered_at && (!booking || group === "booked"),
    cod_amount: booking?.sandbox ? null : cashOf(order, f),
  };
}

/** By courier name (code or name), or NO_COURIER for a parcel that has none yet. */
export function matchesCourier(row: ShipmentRow, courier: string | undefined): boolean {
  if (!courier) return true;
  return row.courier === (courier === NO_COURIER ? null : courierName(courier));
}

/**
 * The parcels the couriers are judged by (issue 581, `lib/courier-performance.ts`): given to a
 * courier or to our own people, or booked. Not a test booking, nor one cancelled before the pickup.
 */
export const isCounted = (r: ShipmentRow): boolean =>
  r.group !== "waiting" && !r.sandbox && !r.booking_cancelled;

export function groupCounts(rows: ShipmentRow[]): Record<ShipmentTab, number> {
  const counts = Object.fromEntries(SHIPMENT_TABS.map((t) => [t, 0])) as Record<
    ShipmentTab,
    number
  >;
  counts.all = rows.length;
  for (const r of rows) counts[r.group]++;
  return counts;
}

/** Parcels that are out and may still be delivered. */
const OUT: readonly ShipmentGroup[] = ["booked", "on_the_way", "on_hold", "failed"];

/**
 * The cash still to collect for these parcels: by the couriers, and apart from it (`own`) by the
 * shop's own people. `unsure`: parcels whose amount is not certain; `tests`: test bookings, which
 * are no real parcels. Neither is in a `total`.
 */
export function codToCollect(rows: ShipmentRow[]) {
  const all = rows.filter((r) => OUT.includes(r.group));
  const real = all.filter((r) => !r.sandbox);
  const cash = (out: ShipmentRow[]) => ({
    total: out.reduce((sum, r) => sum + (r.cod_amount ?? 0), 0),
    unsure: out.filter((r) => r.cod_amount === null).length,
  });
  return {
    ...cash(real.filter((r) => !r.own_delivery)),
    tests: all.length - real.length,
    own: cash(real.filter((r) => r.own_delivery)),
  };
}

/**
 * The newest parcels packed in the date range (Dhaka days, both included), pickup orders left out.
 * `locationId`: only the parcels packed there.
 */
export async function loadShipments(
  container: MedusaContainer,
  range: { from?: string; to?: string },
  locationId?: string | null,
): Promise<{ rows: ShipmentRow[]; capped: boolean }> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const from = dhakaDay(range.from);
  const to = dhakaDay(range.to, true);
  const { data, metadata } = await query.graph({
    entity: "fulfillment",
    fields: ["id", "order.id"],
    filters: {
      // A shipped and cancelled one came back or is lost (lib/parcel-state.ts).
      $or: [{ canceled_at: null }, { shipped_at: { $ne: null } }],
      ...(locationId && { location_id: locationId }),
      ...((from || to) && { created_at: { ...(from && { $gte: from }), ...(to && { $lt: to }) } }),
    },
    pagination: { skip: 0, take: SHIPMENTS_CAP, order: { created_at: "DESC", id: "ASC" } },
  });
  const parcels = data as unknown as { id: string; order?: { id: string } | null }[];
  const capped = (metadata?.count ?? 0) > parcels.length;
  const orderIds = [...new Set(parcels.flatMap((p) => p.order?.id ?? []))];
  if (!orderIds.length) return { rows: [], capped };

  const [{ data: orders }, options, templates, events] = await Promise.all([
    query.graph({ entity: "order", fields: ORDER_FIELDS, filters: { id: orderIds } }),
    container
      .resolve(Modules.FULFILLMENT)
      .listShippingOptions({}, { relations: ["type"], take: null }),
    trackingTemplates(container),
    currentEventsOf(
      container,
      parcels.map((p) => p.id),
    ),
  ]);
  const pickup = new Set(options.filter((o) => o.type?.code === STORE_PICKUP).map((o) => o.id));
  const read = await withCashAnswers(container, orders as unknown as ShipmentOrder[]);
  const byId = new Map(read.map((o) => [o.id, o]));
  const rows = parcels.flatMap((p) => {
    const order = byId.get(p.order?.id ?? "");
    const f = order?.fulfillments?.find((x) => x.id === p.id);
    if (!order || !f) return [];
    if (order.shipping_methods?.some((m) => pickup.has(m.shipping_option_id ?? ""))) return [];
    return [toShipment(order, f, templates, events)];
  });
  return { rows, capped };
}
