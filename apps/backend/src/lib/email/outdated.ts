import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { CourierStatus } from "../courier-api/provider";
import { isOwnDelivery } from "../couriers";
import { customerCancelOf } from "../order-cancel";
import { openOrderChange } from "../order-return";
import { milestonesOf } from "../order-tracking";
import { emailChannelOff, eventForQueuedTemplate } from "../notifications/gate";
import { currentEventsOf, parcelStatus, type CurrentEvents } from "../parcel-status";
import type { EmailRef } from "./order-emails";
import type { TemplateId } from "./templates";

type OrderNow = {
  status: string;
  /** Set by a cancel, cleared when staff undo it. */
  canceled_at?: unknown;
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

/** `canceled_at` too: an order archived after its cancel has the status `archived`. */
const cancelled = (o: OrderNow) => o.status === "canceled" || !!o.canceled_at;
const active = (o: OrderNow) => (o.fulfillments ?? []).filter((f) => f && !f.canceled_at);
const parcelOf = (o: OrderNow, ref: Partial<EmailRef>) =>
  active(o).find((x) => x!.id === ref.fulfillment_id);
type Booking = { status?: string; raw_status?: string | null; sandbox?: unknown };
/** A booking left on an own delivery was cancelled at the courier: not this parcel's status. */
const bookingOf = (f: { metadata?: Record<string, unknown> | null } | null | undefined) =>
  (isOwnDelivery(f?.metadata?.courier) ? null : f?.metadata?.courier_booking) as
    Booking | null | undefined;
/** Booked on a courier's test server, perhaps after the email was queued: no parcel exists. */
const testParcel = (o: OrderNow, ref: Partial<EmailRef>) =>
  (o.fulfillments ?? []).some((f) => f?.id === ref.fulfillment_id && !!bookingOf(f)?.sandbox);
/**
 * A courier's wording for an attempt that really failed at the customer's door. An allow-list:
 * Pathao's "Delivery Failed"; Steadfast has no such status. A hold (`on_hold`, `hold`) is not one.
 */
export const isFailedAttempt = (raw: string | null | undefined) =>
  /^delivery[\s_-]+failed$/i.test(raw?.trim() ?? "");

/** Yes, no, or: yes if this newer email replaces it, which the shop can have switched off. */
type Outdated = boolean | TemplateId;

/**
 * The parcel was delivered, cancelled, is on its way back or only a test booking, so the email
 * would be wrong; or one of the `newer` emails is about what happened after it. A parcel on hold
 * sends no email, so a hold replaces nothing. Without an API booking the status is what staff
 * entered (issue 483), and an email about a `status` is wrong once that was withdrawn or overtaken.
 */
const parcelPast =
  (status: CourierStatus | null, ...newer: TemplateId[]) =>
  (o: OrderNow, ref: Partial<EmailRef>): Outdated => {
    const f = parcelOf(o, ref);
    const booking = bookingOf(f);
    const over = !f || !!f.delivered_at || OVER.includes(booking?.status ?? "");
    if (cancelled(o) || over || testParcel(o, ref)) return true;
    const current = booking ? booking.status : o.events.get(f.id)?.status;
    const now: TemplateId | null =
      current === "out_for_delivery"
        ? "order-out-for-delivery"
        : current === "failed_attempt" && (!booking || isFailedAttempt(booking.raw_status))
          ? "order-delivery-failed"
          : null;
    if (now && newer.includes(now)) return now;
    return !booking && !!status && parcelStatus(o, f, o.events)?.status !== status;
  };
const pastShipped = parcelPast(null, "order-out-for-delivery", "order-delivery-failed");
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
  typeof ALWAYS_TRUE | ((o: OrderNow, ref: Partial<EmailRef>) => Outdated)
> = {
  // The customer's receipt until the order is cancelled; `moved_on` leaves out its next steps.
  "order-placed": cancelled,
  "staff-new-order": cancelled,
  "order-shipped": (o, ref) =>
    pastShipped(o, ref) || (tickedOut(o, ref) && "order-out-for-delivery"),
  "order-out-for-delivery": parcelPast("out_for_delivery", "order-delivery-failed"),
  "order-delivery-failed": parcelPast("failed_attempt", "order-out-for-delivery"),
  "order-delivered": testParcel,
  // Collected, or staff took the "ready" mark off again (`queueEmail` sends it if they set it anew).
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
      "canceled_at",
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
  order.events = await currentEventsOf(container, ref.fulfillment_id ? [ref.fulfillment_id] : []);
  if (template === "staff-return-request") {
    order.open_change = await openOrderChange(container, ref.order_id);
  }
  const answer = outdated(order, ref);
  if (typeof answer === "boolean") return answer;
  const event = eventForQueuedTemplate(answer);
  return !event || !(await emailChannelOff(container, event));
}
