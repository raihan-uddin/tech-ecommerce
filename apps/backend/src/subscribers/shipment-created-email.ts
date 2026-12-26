import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { buildOrderEmailData, queueEmail } from "../lib/email/order-emails";
import { readShipment } from "../lib/shipments";

/**
 * Shipped (#624, #487): when staff mark a fulfilment shipped with the courier and tracking
 * number, or with the shop's own people, the customer gets one email per fulfilment. Staff
 * can skip it with Medusa's "notify customer" switch off (`no_notification`).
 */
export default async function shipmentCreatedEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string; no_notification?: boolean }>) {
  if (data.no_notification) return;
  const found = await readShipment(container, data.id);
  if (!found?.shipment.tracking_number && !found?.shipment.own_delivery) return;
  const email = await buildOrderEmailData(container, found.orderId);
  if (!email?.order.email) return;
  await queueEmail(container, {
    to: email.order.email,
    template: "order-shipped",
    ref: { order_id: found.orderId, locale: email.locale, fulfillment_id: data.id },
    idempotency_key: `order-shipped:${data.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: "shipment.created" };
