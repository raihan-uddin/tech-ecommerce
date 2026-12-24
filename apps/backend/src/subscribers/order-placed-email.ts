import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { buildOrderEmailData, orderAlertRecipients, queueEmail } from "../lib/email/order-emails";

/**
 * Order placed (#487): the customer's confirmation (COD: "we'll call to confirm"; pickup: "we'll
 * tell you when it's ready"), if they gave an email, and the staff alert for every order (issue 2135). Runs in the worker after the order exists, so
 * email problems never block checkout. Idempotent per order (and per staff address).
 */
export default async function orderPlacedEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const email = await buildOrderEmailData(container, data.id);
  if (!email) return;
  if (email.order.email) {
    await queueEmail(container, {
      to: email.order.email,
      template: "order-placed",
      ref: { order_id: data.id, locale: email.locale },
      idempotency_key: `order-placed:${data.id}`,
      trigger: name,
    });
  }
  for (const to of await orderAlertRecipients(container)) {
    await queueEmail(container, {
      to,
      template: "staff-new-order",
      ref: { order_id: data.id, locale: email.locale },
      idempotency_key: `staff-new-order:${data.id}:${to.toLowerCase()}`,
      trigger: name,
    });
  }
}

export const config: SubscriberConfig = { event: "order.placed" };
