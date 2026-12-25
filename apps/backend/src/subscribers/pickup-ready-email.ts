import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { buildOrderEmailData, queueEmail } from "../lib/email/order-emails";

/**
 * Ready for pickup (#624, #487): staff mark a store-pickup order ready (`order.metadata.
 * pickup_ready`, set by the admin widget), and the customer gets one email per order.
 */
export default async function pickupReadyEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const email = await buildOrderEmailData(container, data.id);
  if (!email?.order.email || email.order.fulfilment !== "pickup" || !email.order.pickup_ready)
    return;
  await queueEmail(container, {
    to: email.order.email,
    template: "order-ready-for-pickup",
    ref: { order_id: data.id, locale: email.locale },
    idempotency_key: `order-ready-for-pickup:${data.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: "order.updated" };
