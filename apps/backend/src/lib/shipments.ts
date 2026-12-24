import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { COURIER_STATUSES, type CourierStatus } from "./courier-api/provider";
import { courierName, isOwnDelivery, trackingLink, trackingTemplates } from "./couriers";

export type ShipmentView = {
  courier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  /** The shop's own people bring it: no courier and no tracking number. */
  own_delivery: boolean;
  shipped_at: string | null;
  delivered_at: string | null;
  /**
   * The parcel's store status as last reported by the courier's API, and when it last changed
   * (issue 505). Both null for a parcel booked by hand: nothing is reported for it.
   */
  courier_status: CourierStatus | null;
  courier_status_at: string | null;
};

type FulfillmentRow = {
  id: string;
  metadata?: Record<string, unknown> | null;
  shipped_at?: string | Date | null;
  delivered_at?: string | Date | null;
  canceled_at?: string | Date | null;
  labels?: { tracking_number?: string | null; tracking_url?: string | null }[];
};

export const FULFILLMENT_FIELDS = [
  "id",
  "metadata",
  "shipped_at",
  "delivered_at",
  "canceled_at",
  "labels.tracking_number",
  "labels.tracking_url",
];

const iso = (d: string | Date | null | undefined) => (d ? new Date(d).toISOString() : null);

/**
 * Status and time from `metadata.courier_booking` (written by courier-api/booking.ts). Only
 * these two leave the staff-only booking: no consignment id, no courier wording.
 */
function courierStatus(metadata: Record<string, unknown> | null | undefined) {
  const b = metadata?.courier_booking;
  const { status, status_at } = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const known = COURIER_STATUSES.find((s) => s === status) ?? null;
  const at = typeof status_at === "string" ? Date.parse(status_at) : NaN;
  return {
    courier_status: known,
    courier_status_at: known && !Number.isNaN(at) ? new Date(at).toISOString() : null,
  };
}

/** Courier, tracking number and link for one fulfilment (manual courier, #624). */
export function shipmentView(f: FulfillmentRow, templates: Record<string, string>): ShipmentView {
  const label = (f.labels ?? []).find((l) => l.tracking_number) ?? f.labels?.[0];
  const number = label?.tracking_number ?? null;
  const own = isOwnDelivery(f.metadata?.courier);
  return {
    courier: courierName(f.metadata?.courier),
    tracking_number: number,
    tracking_url: number
      ? trackingLink(f.metadata?.courier, number, label?.tracking_url, templates)
      : null,
    own_delivery: own,
    shipped_at: iso(f.shipped_at),
    delivered_at: iso(f.delivered_at),
    // A booking left on an own delivery was cancelled at the courier: not this parcel's status.
    ...courierStatus(own ? null : f.metadata),
  };
}

/** One fulfilment with its order id, for the shipped and parcel status emails. */
export async function readShipment(container: MedusaContainer, fulfillmentId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "fulfillment",
    fields: [...FULFILLMENT_FIELDS, "order.id"],
    filters: { id: fulfillmentId },
  });
  const f = data[0] as (FulfillmentRow & { order?: { id: string } | null }) | undefined;
  if (!f?.order?.id) return null;
  const booking = f.metadata?.courier_booking as { sandbox?: unknown } | null | undefined;
  return {
    orderId: f.order.id,
    canceled: !!f.canceled_at,
    /**
     * Booked on a courier's test server: no parcel exists and the customer is told nothing. Not an
     * own delivery: a booking left on it was cancelled.
     */
    test: !!booking?.sandbox && !isOwnDelivery(f.metadata?.courier),
    shipment: shipmentView(f, await trackingTemplates(container)),
  };
}
