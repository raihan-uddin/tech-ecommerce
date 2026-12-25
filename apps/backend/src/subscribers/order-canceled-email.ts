import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { buildOrderEmailData, queueEmail } from "../lib/email/order-emails";
import { orderEmailOutdated } from "../lib/email/outdated";

/**
 * Order cancelled (#487): tells the customer once per order, by email, SMS and push, and only while
 * the order is still cancelled. If that cannot be read now, the email is queued: it is asked again
 * before every try, and a failed one is retried (`retry-failed-emails`).
 */
export default async function orderCanceledEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const email = await buildOrderEmailData(container, data.id);
  if (!email?.order.email) return;
  const ref = { order_id: data.id, locale: email.locale };
  if (await orderEmailOutdated(container, "order-canceled", ref).catch(() => false)) return;
  await queueEmail(container, {
    to: email.order.email,
    template: "order-canceled",
    ref,
    idempotency_key: `order-canceled:${data.id}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: "order.canceled" };
