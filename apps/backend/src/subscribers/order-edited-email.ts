import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, OrderEditWorkflowEvents } from "@medusajs/framework/utils";
import { orderEdit } from "../lib/email/order-edit";
import { buildOrderEmailData, queueEmail } from "../lib/email/order-emails";
import { withOrderMetadataLock } from "../lib/order-metadata";

/**
 * Staff confirmed an order edit (issue 2089): the customer gets one email per edit with what
 * changed, the new total and what is still to pay. Not with the "notify customer" switch off
 * (`no_notification`), and not when nothing changed for the customer.
 */
export default async function orderEditedEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{
  order_id: string;
  actions?: { version?: number | null }[] | null;
  no_notification?: boolean | null;
}>) {
  // Every confirmed change makes a new version of the order; its actions carry the number.
  const version = data.actions?.[0]?.version;
  if (data.no_notification || !version) return;
  // The confirm route holds this lock until the cash payment follows the new total.
  await withOrderMetadataLock(container, data.order_id, async () => {}).catch(() =>
    // The amount to pay is then not certain and the email leaves it out.
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[email] order-edited ${data.order_id}: did not wait for the order's lock`),
  );
  const { changes, total_changed } = await orderEdit(container, data.order_id, version);
  if (!changes.length && !total_changed) return;
  const email = await buildOrderEmailData(container, data.order_id);
  if (!email) return;
  await queueEmail(container, {
    to: email.order.email,
    template: "order-edited",
    ref: { order_id: data.order_id, locale: email.locale, version },
    idempotency_key: `order-edited:${data.order_id}:${version}`,
    trigger: name,
  });
}

export const config: SubscriberConfig = { event: OrderEditWorkflowEvents.CONFIRMED };
