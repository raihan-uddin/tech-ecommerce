import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { settleReservations } from "../lib/cart-stock";

/**
 * Each line of a new order comes from one location (issue 1775). A checkout arranges this before
 * the payment (workflows/hooks/payment-matches-shipping.ts); a draft order that becomes an order
 * has no such step in Medusa, so it is done here, right after. Nothing to move = nothing written.
 */
export default async function orderLineLocations({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["sales_channel_id", "items.id", "items.variant_id", "items.quantity"],
    filters: { id: data.id },
  });
  const order = orders[0] as unknown as
    | {
        sales_channel_id?: string | null;
        items?: ({ id: string; variant_id?: string | null; quantity: unknown } | null)[];
      }
    | undefined;
  await settleReservations(
    container,
    order?.sales_channel_id,
    (order?.items ?? []).filter((i) => !!i),
  );
}

export const config: SubscriberConfig = { event: "order.placed" };
