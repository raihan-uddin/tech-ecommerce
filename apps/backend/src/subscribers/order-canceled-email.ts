import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { buildOrderEmailData, queueEmail } from "../lib/email/order-emails";

/** Order cancelled (#487): tells the customer once per order. */
export default async function orderCanceledEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const email = await buildOrderEmailData(container, data.id);
  if (!email) return;
  await queueEmail(container, {
    to: email.order.email,
    template: "order-canceled",
    ref: { order_id: data.id, locale: email.locale },
    idempotency_key: `order-canceled:${data.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: "order.canceled" };
