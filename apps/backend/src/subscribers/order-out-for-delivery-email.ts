import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import {
  ORDER_OUT_FOR_DELIVERY,
  queueOutForDeliveryEmail,
} from "../lib/email/delivery-status-emails";

/** Out for delivery (issue 508): staff set the order's milestone; one email. */
export default async function orderOutForDeliveryEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  await queueOutForDeliveryEmail(container, data.id, name);
}

export const config: SubscriberConfig = { event: ORDER_OUT_FOR_DELIVERY };
