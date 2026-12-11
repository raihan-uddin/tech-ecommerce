import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordPricePoints } from "../lib/price-history";
import { affectedProducts } from "./search-sync";

/**
 * Price history (issue 905): after every event that can change what a shopper pays (a new
 * product or variant, a variant edit, which is how its prices are edited, and every price-list
 * change), the affected variants' prices are compared with their last recorded point. Failures
 * are logged, never thrown: a missed point must not fail a staff edit.
 */
export default async function priceHistory({
  event: { name, data },
  container,
}: SubscriberArgs<Parameters<typeof affectedProducts>[2]>) {
  try {
    await recordPricePoints(container, await affectedProducts(container, name, data));
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[price-history] failed after ${name}: ${(err as Error).message}`);
  }
}

export const config: SubscriberConfig = {
  event: [
    "product.created",
    "product-variant.created",
    "product-variant.updated",
    "price-list.created",
    "price-list.updated",
    "price-list.prices_added",
    "price-list.prices_updated",
    "price-list.prices_removed",
  ],
};
