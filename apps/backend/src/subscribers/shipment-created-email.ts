import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { buildOrderEmailData, queueEmail } from "../lib/email/order-emails";
import { readShipment } from "../lib/shipments";

/**
 * Shipped (#624, #487): when staff mark a fulfilment shipped with the courier and tracking
 * number, the customer gets one email per fulfilment (courier, number, tracking link). Staff
 * can skip it with Medusa's "notify customer" switch off (`no_notification`).
 */
export default async function shipmentCreatedEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string; no_notification?: boolean }>) {
  if (data.no_notification) return;
  const found = await readShipment(container, data.id);
  if (!found?.shipment.tracking_number) return;
  const email = await buildOrderEmailData(container, found.orderId);
  if (!email) return;
  const { courier, tracking_number, tracking_url } = found.shipment;
  await queueEmail(container, {
    to: email.order.email,
    template: "order-shipped",
    data: { ...email, shipment: { courier, tracking_number, tracking_url } },
    idempotency_key: `order-shipped:${data.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: "shipment.created" };
