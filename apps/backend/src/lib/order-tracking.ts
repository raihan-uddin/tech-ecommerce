import type { MedusaContainer } from "@medusajs/framework/types";
import { normalizeBdMobile, toLatinDigits } from "./bd-mobile";
import { trackingTemplates } from "./couriers";
import { fulfilmentType } from "./email/order-emails";
import { FULFILLMENT_FIELDS, shipmentView } from "./shipments";

export type TrackingStatus = "placed" | "ready_for_pickup" | "shipped" | "delivered" | "canceled";

/** Order fields `trackingView` needs (query.graph on "order"). */
export const TRACKING_FIELDS = [
  "id",
  "display_id",
  "status",
  "metadata",
  "shipping_methods.shipping_option_id",
  ...FULFILLMENT_FIELDS.map((f) => `fulfillments.${f}`),
];

export type TrackingOrderRow = {
  id: string;
  display_id: number;
  status: string;
  metadata: Record<string, unknown> | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
  fulfillments?: (Parameters<typeof shipmentView>[0] & { canceled_at?: unknown })[];
};

/**
 * Status and courier tracking of one order (#624, #341 launch part), with no personal data.
 * Status: canceled → delivered → shipped → ready_for_pickup → placed (first that applies).
 * `delivered_at` counts every fulfilment, shipped or not: a store pickup is never shipped, staff
 * mark it picked up (#796). `shipments` are only the fulfilments handed to a courier.
 */
export async function trackingView(container: MedusaContainer, order: TrackingOrderRow) {
  const templates = await trackingTemplates(container);
  const views = (order.fulfillments ?? [])
    .filter((f) => !f.canceled_at)
    .map((f) => shipmentView(f, templates));
  const shipments = views.filter((s) => s.shipped_at);
  const delivered_at =
    views
      .map((s) => s.delivered_at)
      .filter((d): d is string => !!d)
      .sort()
      .at(-1) ?? null;
  const fulfilment = await fulfilmentType(container, order);
  const status: TrackingStatus =
    order.status === "canceled"
      ? "canceled"
      : delivered_at
        ? "delivered"
        : shipments.length
          ? "shipped"
          : fulfilment === "pickup" && order.metadata?.pickup_ready
            ? "ready_for_pickup"
            : "placed";
  return { display_id: order.display_id, status, fulfilment, delivered_at, shipments };
}

/**
 * Guest lookup input (#710), from a raw body: the order number as a positive integer ("#12",
 * " 012" and Bangla digits are accepted) and the phone as "01XXXXXXXXX". null = cannot match.
 * The rate limit keys and the route both use this, so two spellings share one counter.
 */
export function lookupInput(body: unknown): { displayId: number | null; phone: string | null } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const raw =
    typeof b.display_id === "number" || typeof b.display_id === "string"
      ? toLatinDigits(String(b.display_id)).trim().replace(/^#/, "")
      : "";
  const n = /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  return {
    displayId: n > 0 ? n : null,
    phone: typeof b.phone === "string" ? normalizeBdMobile(b.phone.slice(0, 40)) : null,
  };
}
