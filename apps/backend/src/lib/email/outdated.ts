import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { customerCancelOf } from "../order-cancel";
import type { EmailRef } from "./order-emails";
import type { TemplateId } from "./templates";

type OrderNow = {
  status: string;
  metadata?: Record<string, unknown> | null;
  fulfillments?: ({
    id: string;
    delivered_at?: unknown;
    canceled_at?: unknown;
    metadata?: Record<string, unknown> | null;
  } | null)[];
};
/** Courier statuses after which a parcel is no longer on its way to the customer. */
const OVER = ["delivered", "cancelled", "returning", "returned"];

const cancelled = (o: OrderNow) => o.status === "canceled";
const active = (o: OrderNow) => (o.fulfillments ?? []).filter((f) => f && !f.canceled_at);
/** The parcel was delivered, cancelled or is on its way back. */
const parcelOver = (o: OrderNow, ref: Partial<EmailRef>) => {
  const f = active(o).find((x) => x!.id === ref.fulfillment_id);
  const booking = f?.metadata?.courier_booking as { status?: unknown } | null | undefined;
  return cancelled(o) || !f || !!f.delivered_at || OVER.includes(String(booking?.status));
};
const ALWAYS_TRUE = "always true";

/**
 * When an order email is no longer true. An email is retried for hours after an outage, so the
 * order may have moved on. Every template is listed: a new one has to decide here.
 */
const OUTDATED: Record<
  TemplateId,
  typeof ALWAYS_TRUE | ((o: OrderNow, ref: Partial<EmailRef>) => boolean)
> = {
  // The customer's receipt until the order is cancelled; `moved_on` leaves out its next steps.
  "order-placed": cancelled,
  "staff-new-order": cancelled,
  "order-shipped": parcelOver,
  "order-out-for-delivery": parcelOver,
  "order-delivery-failed": parcelOver,
  "order-delivered": ALWAYS_TRUE,
  // Collected, or staff took the "ready" mark off again.
  "order-ready-for-pickup": (o) =>
    cancelled(o) || !o.metadata?.pickup_ready || active(o).some((f) => !!f!.delivered_at),
  "order-canceled": ALWAYS_TRUE,
  // "The customer asks to cancel": staff did it already.
  "staff-customer-cancel": (o) =>
    cancelled(o) && customerCancelOf(o.metadata)?.outcome === "requested",
};

/** Asked when a parcel email is queued, and just before any order email is sent or retried. */
export async function orderEmailOutdated(
  container: MedusaContainer,
  template: string,
  ref: Partial<EmailRef> | null | undefined,
): Promise<boolean> {
  const outdated = Object.hasOwn(OUTDATED, template) && OUTDATED[template as TemplateId];
  if (!outdated || outdated === ALWAYS_TRUE || !ref?.order_id) return false;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "status",
      "metadata",
      "fulfillments.id",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
      "fulfillments.metadata",
    ],
    filters: { id: ref.order_id },
  });
  const order = data[0] as unknown as OrderNow | undefined;
  return !!order && outdated(order, ref);
}
