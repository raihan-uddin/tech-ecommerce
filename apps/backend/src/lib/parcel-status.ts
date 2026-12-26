import type { MedusaContainer } from "@medusajs/framework/types";
import { SHIPPING_MODULE } from "../modules/shipping";
import type ShippingModuleService from "../modules/shipping/service";
import type { CourierStatus } from "./courier-api/provider";
import { parcelBooking } from "./couriers";

/**
 * Where a parcel is now (issue 483), worked out when it is read and never stored. Every reader
 * uses these functions, so the tracking page, the lists and the emails cannot disagree.
 */
type ParcelRow = {
  id: string;
  shipped_at?: unknown;
  delivered_at?: unknown;
  canceled_at?: unknown;
  metadata?: Record<string, unknown> | null;
};
type OrderRow = { metadata?: Record<string, unknown> | null };
/** Fulfilment id → the newest status staff entered for it. */
export type CurrentEvents = Map<string, { status: CourierStatus; happened_at: string | Date }>;

const iso = (t: unknown) => {
  const d = t ? new Date(t as string) : null;
  return d && !Number.isNaN(+d) ? d.toISOString() : null;
};

/** The newest status staff entered for each of these parcels, in one query. */
export async function currentEventsOf(
  container: MedusaContainer,
  fulfillmentIds: string[],
): Promise<CurrentEvents> {
  if (!fulfillmentIds.length) return new Map();
  const rows = await container
    .resolve<ShippingModuleService>(SHIPPING_MODULE)
    .currentEvents(fulfillmentIds);
  return new Map(rows.map((e) => [e.fulfillment_id, e]));
}

/** "Out for delivery" as staff once ticked it for the whole order, before issue 483. */
const oldTick = (order: OrderRow) =>
  iso((order.metadata?.tracking as { out_for_delivery_at?: unknown } | null)?.out_for_delivery_at);

/**
 * A parcel's current status and since when; null while it waits in the shop. The first that
 * applies: delivered, the courier's API, what staff entered last, the order's old tick (only for a
 * parcel that left), handed over.
 */
export function parcelStatus(
  order: OrderRow,
  f: ParcelRow,
  events: CurrentEvents,
): { status: CourierStatus; at: string | null } | null {
  if (f.delivered_at) return { status: "delivered", at: iso(f.delivered_at) };
  const booking = parcelBooking(f);
  if (booking?.status) {
    return { status: booking.status as CourierStatus, at: iso(booking.status_at) };
  }
  const event = events.get(f.id);
  if (event) return { status: event.status, at: iso(event.happened_at) };
  if (!f.shipped_at) return null;
  const tick = oldTick(order);
  return tick
    ? { status: "out_for_delivery", at: tick }
    : { status: "handed_to_courier", at: iso(f.shipped_at) };
}

/**
 * Whether the order is out for delivery, and since when (the newest of its parcels). Test bookings
 * do not count. An old tick also counts while no parcel has left: it says what it said before.
 */
export function orderOutForDelivery(
  order: OrderRow & { fulfillments?: (ParcelRow | null)[] },
  events: CurrentEvents,
): { at: string | null } | null {
  const parcels = (order.fulfillments ?? []).filter(
    (f): f is ParcelRow => !!f && !f.canceled_at && !parcelBooking(f)?.sandbox,
  );
  const times = parcels.flatMap((f) => {
    const s = parcelStatus(order, f, events);
    return s?.status === "out_for_delivery" ? [s.at] : [];
  });
  if (times.length) {
    return {
      at:
        times
          .filter((t) => t !== null)
          .sort()
          .at(-1) ?? null,
    };
  }
  const tick = parcels.some((f) => f.shipped_at) ? null : oldTick(order);
  return tick ? { at: tick } : null;
}
