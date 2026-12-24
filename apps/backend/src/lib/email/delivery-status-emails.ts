import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { readShipment } from "../shipments";
import { buildOrderEmailData, queueEmail, type EmailRef } from "./order-emails";

/**
 * Parcel status emails (issue 508): out for delivery, delivered and a failed delivery attempt.
 * One email per parcel and status: on every path the idempotency key is
 * `<template>:<fulfilment id>`, a unique column of the notification table, so a retried job, a
 * repeated event, a second worker, or staff and the courier reporting the same thing never send
 * it twice. A store pickup gets none (it has "ready for pickup").
 */
const TEMPLATES = {
  out_for_delivery: "order-out-for-delivery",
  delivered: "order-delivered",
  failed_attempt: "order-delivery-failed",
} as const;

/**
 * A courier's wording for an attempt that really failed at the customer's door. An allow-list:
 * Pathao's "Delivery Failed"; Steadfast has no such status. A hold (`on_hold`, `hold`) is not one.
 */
export const isFailedAttempt = (raw: string | null) =>
  /^delivery[\s_-]+failed$/i.test(raw?.trim() ?? "");

/** Courier statuses after which "out for delivery" and "could not be delivered" are old news. */
const OVER = ["delivered", "cancelled", "returning", "returned"];
/** Each of the two is also old news once the other has happened: a late one must not follow it. */
const NEWER: Record<string, string> = {
  [TEMPLATES.out_for_delivery]: "failed_attempt",
  [TEMPLATES.failed_attempt]: "out_for_delivery",
};

/**
 * True when a parcel status email is no longer true: the parcel was delivered, cancelled, is on
 * its way back, or its courier status moved between "out for delivery" and "failed attempt". Asked when the email is queued and again when it is sent, which may be a retry an
 * hour later. "Delivered" is never out of date.
 */
export async function parcelEmailOutdated(
  container: MedusaContainer,
  template: string,
  ref: Partial<EmailRef> | null | undefined,
): Promise<boolean> {
  const newer = NEWER[template];
  if (!newer) return false;
  const found = ref?.fulfillment_id ? await readShipment(container, ref.fulfillment_id) : null;
  if (!found) return true;
  const { delivered_at, courier_status } = found.shipment;
  return !!delivered_at || found.canceled || [...OVER, newer].includes(courier_status ?? "");
}

/** Staff ticked "out for delivery" on an order (`update-order-tracking` workflow). */
export const ORDER_OUT_FOR_DELIVERY = "order.out_for_delivery";

/**
 * A parcel reached `status` (a store status of COURIER_STATUSES): from the courier status job,
 * from "mark as delivered" and from the staff milestone below. Statuses without an email do
 * nothing, and neither does a parcel booked in a courier's test mode.
 */
export async function queueParcelStatusEmail(
  container: MedusaContainer,
  fulfillmentId: string,
  status: string,
  trigger: string,
) {
  if (!Object.hasOwn(TEMPLATES, status)) return;
  const template = TEMPLATES[status as keyof typeof TEMPLATES];
  const found = await readShipment(container, fulfillmentId);
  if (!found || found.test) return;
  if (await parcelEmailOutdated(container, template, { fulfillment_id: fulfillmentId })) return;
  const email = await buildOrderEmailData(container, found.orderId);
  if (!email || email.order.fulfilment === "pickup") return;
  await queueEmail(container, {
    to: email.order.email,
    template,
    ref: {
      order_id: found.orderId,
      locale: email.locale,
      fulfillment_id: fulfillmentId,
    },
    idempotency_key: `${template}:${fulfillmentId}`,
    trigger,
  });
}

/**
 * Staff set the order's "out for delivery" milestone, which belongs to the order, not a parcel.
 * It is sent for each of the order's parcels on their way (handed to a courier and not
 * delivered; when none was handed over, the packed ones), under the parcel's own key, so the
 * courier reporting the same status sends nothing more. An order without a parcel yet gets none.
 */
export async function queueOutForDeliveryEmail(
  container: MedusaContainer,
  orderId: string,
  trigger: string,
) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "fulfillments.id",
      "fulfillments.shipped_at",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
    ],
    filters: { id: orderId },
  });
  type Parcel = { id: string; shipped_at?: unknown; delivered_at?: unknown; canceled_at?: unknown };
  const order = data[0] as unknown as { fulfillments?: (Parcel | null)[] } | undefined;
  const open = (order?.fulfillments ?? []).filter(
    (f): f is Parcel => !!f && !f.delivered_at && !f.canceled_at,
  );
  const shipped = open.filter((f) => f.shipped_at);
  for (const parcel of shipped.length ? shipped : open) {
    await queueParcelStatusEmail(container, parcel.id, "out_for_delivery", trigger);
  }
}
