import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { accountOfGuestOrder, joinAndTell } from "../lib/order-join";

/**
 * Order placed without signing in by somebody who has an account (issue 2112): it joins that
 * account now, under the rules of lib/order-join.ts, not only at the next sign-in.
 */
export default async function orderPlacedJoin({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const account = await accountOfGuestOrder(container, data.id);
  if (account) await joinAndTell(container, account, "order_placed", data.id);
}

export const config: SubscriberConfig = { event: "order.placed" };
