import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { queueParcelStatusEmail } from "../lib/email/delivery-status-emails";

/**
 * Delivered (issue 508): a parcel is marked delivered, by staff in the admin or by the courier
 * status job, and the customer gets one email per parcel. Staff can skip it with Medusa's "notify
 * customer" switch off (`no_notification`).
 */
export default async function deliveryCreatedEmail({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string; no_notification?: boolean }>) {
  if (data.no_notification) return;
  await queueParcelStatusEmail(container, data.id, "delivered", name);
}

export const config: SubscriberConfig = { event: "delivery.created" };
