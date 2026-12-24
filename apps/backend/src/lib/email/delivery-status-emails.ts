import type { MedusaContainer } from "@medusajs/framework/types";
import { readShipment } from "../shipments";
import { buildOrderEmailData, queueEmail } from "./order-emails";
import { orderEmailOutdated } from "./outdated";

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

/**
 * A parcel reached `status` (a store status of COURIER_STATUSES): from the courier status job,
 * from "mark as delivered" and from what staff enter (lib/parcel-events.ts). Statuses without an email do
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
  const parcel = { order_id: found.orderId, fulfillment_id: fulfillmentId };
  if (await orderEmailOutdated(container, template, parcel)) return;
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
