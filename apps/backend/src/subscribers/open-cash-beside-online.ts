import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { besideOnline, openWhatIsOwed, readCash } from "../lib/cash-payment";
import { withOrderMetadataLock } from "../lib/order-metadata";

/** The order of a received payment (`payment.captured`) or of a delivered parcel (`delivery.created`). */
async function orderOf(container: MedusaContainer, name: string, id: string) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  if (name === "delivery.created") {
    const { data } = await query.graph({
      entity: "fulfillment",
      fields: ["order.id"],
      filters: { id },
    });
    return (data[0] as unknown as { order?: { id: string } | null } | undefined)?.order?.id;
  }
  const { data } = await query.graph({
    entity: "payment",
    fields: ["payment_collection.order.id"],
    filters: { id },
  });
  type Paid = { payment_collection?: { order?: { id: string } | null } | null };
  return (data[0] as unknown as Paid | undefined)?.payment_collection?.order?.id;
}

/**
 * An order paid by hand with an online payment beside it (issue 2094): when that money arrives, and
 * again at the delivery, the open cash payment becomes what is still owed, so that "Cash received" has
 * the right amount. Any other order is left alone.
 */
export default async function openCashBesideOnline({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = await orderOf(container, name, data.id);
  if (!orderId) return;
  await withOrderMetadataLock(container, orderId, async () => {
    const cash = await readCash(container, orderId);
    if (!cash || !besideOnline(cash)) return;
    await openWhatIsOwed(container, orderId, { user_id: null, role: null });
  });
}

export const config: SubscriberConfig = { event: ["payment.captured", "delivery.created"] };
