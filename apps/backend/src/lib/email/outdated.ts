import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { bookingOf } from "../courier-api/booking";
import type { CourierStatus } from "../courier-api/provider";
import { customerCancelOf } from "../order-cancel";
import { openOrderChange } from "../order-return";
import { milestonesOf } from "../order-tracking";
import { currentEventsOf, parcelStatus, type CurrentEvents } from "../parcel-status";
import type { EmailRef } from "./order-emails";
import type { TemplateId } from "./templates";

type OrderNow = {
  status: string;
  customer_id?: string | null;
  /** Read for `staff-return-request` only. */
  open_change?: { change_type?: string | null; created_by?: string | null } | null;
  metadata?: Record<string, unknown> | null;
  /** What staff entered last about the email's parcel (issue 483). */
  events: CurrentEvents;
  fulfillments?: ({
    id: string;
    shipped_at?: unknown;
    delivered_at?: unknown;
    canceled_at?: unknown;
    metadata?: Record<string, unknown> | null;
  } | null)[];
};
/** Courier statuses after which a parcel is no longer on its way to the customer. */
const OVER = ["delivered", "cancelled", "returning", "returned"];

const cancelled = (o: OrderNow) => o.status === "canceled";
const active = (o: OrderNow) => (o.fulfillments ?? []).filter((f) => f && !f.canceled_at);
const parcelOf = (o: OrderNow, ref: Partial<EmailRef>) =>
  active(o).find((x) => x!.id === ref.fulfillment_id);
/** Booked on a courier's test server, perhaps after the email was queued: no parcel exists. */
const testParcel = (o: OrderNow, ref: Partial<EmailRef>) =>
  (o.fulfillments ?? []).some(
    (f) =>
      f?.id === ref.fulfillment_id &&
      !!(f?.metadata?.courier_booking as { sandbox?: unknown } | null | undefined)?.sandbox,
  );
/** The parcel was delivered or cancelled, or is only a test booking. */
const parcelGone = (o: OrderNow, ref: Partial<EmailRef>) => {
  const f = parcelOf(o, ref);
  return cancelled(o) || !f || !!f.delivered_at || testParcel(o, ref);
};
/**
 * An email about a parcel's `status` when that is over: a late email must not follow the email
 * about what happened after it. By the courier's API: the parcel is over or its status is `newer`.
 * Otherwise what staff entered has to be the parcel's status still (it may have been withdrawn).
 */
const parcelPast =
  (status: CourierStatus, newer: CourierStatus) => (o: OrderNow, ref: Partial<EmailRef>) => {
    if (parcelGone(o, ref)) return true;
    const f = parcelOf(o, ref)!;
    const booking = bookingOf(f);
    if (booking) return [...OVER, newer].includes(booking.status);
    return parcelStatus(o, f, o.events)?.status !== status;
  };
const pastShipped = (o: OrderNow, ref: Partial<EmailRef>) => {
  if (parcelGone(o, ref)) return true;
  const f = parcelOf(o, ref)!;
  const now = bookingOf(f)?.status ?? o.events.get(f.id)?.status;
  return !!now && [...OVER, "out_for_delivery", "failed_attempt"].includes(now);
};
/** Staff ticked "out for delivery" on the order (before issue 483) after this parcel left. */
const tickedOut = (o: OrderNow, ref: Partial<EmailRef>) => {
  const shipped = parcelOf(o, ref)?.shipped_at;
  const out = milestonesOf(o.metadata).out_for_delivery_at;
  return !!shipped && !!out && new Date(out) >= new Date(shipped as string);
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
  "order-shipped": (o, ref) => pastShipped(o, ref) || tickedOut(o, ref),
  "order-out-for-delivery": parcelPast("out_for_delivery", "failed_attempt"),
  "order-delivery-failed": parcelPast("failed_attempt", "out_for_delivery"),
  "order-delivered": testParcel,
  // Collected, or staff took the "ready" mark off again.
  "order-ready-for-pickup": (o) =>
    cancelled(o) || !o.metadata?.pickup_ready || active(o).some((f) => !!f!.delivered_at),
  // Only while the order still is cancelled.
  "order-canceled": (o) => !cancelled(o),
  // "The customer asks to cancel": staff did it already.
  "staff-customer-cancel": (o) =>
    cancelled(o) && customerCancelOf(o.metadata)?.outcome === "requested",
  // "Nothing was confirmed yet": staff confirmed or cancelled the customer's request.
  "staff-return-request": (o) =>
    o.open_change?.change_type !== "return_request" || o.open_change.created_by !== o.customer_id,
};

/** Asked when a parcel or cancel email is queued, and just before any order email is sent or retried. */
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
      "customer_id",
      "metadata",
      "fulfillments.id",
      "fulfillments.shipped_at",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
      "fulfillments.metadata",
    ],
    filters: { id: ref.order_id },
  });
  const order = data[0] as unknown as OrderNow | undefined;
  if (!order) return false;
  order.events = await currentEventsOf(
    container,
    ref.fulfillment_id ? [ref.fulfillment_id] : [],
  );
  if (template === "staff-return-request") {
    order.open_change = await openOrderChange(container, ref.order_id);
  }
  return outdated(order, ref);
}
