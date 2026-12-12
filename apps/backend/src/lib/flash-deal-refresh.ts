import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordPricePoints } from "./price-history";
import { syncSearchProducts } from "./search/sync";
import { revalidateProducts } from "./storefront-revalidate";

/**
 * Re-indexes the products, records their price in the price history and revalidates their
 * storefront pages and the listings, after their
 * price changed with no staff edit behind it (a deal's start or end, a sold-out product).
 * Best effort: failures are logged, never thrown.
 */
export async function refreshProducts(container: MedusaContainer, productIds: string[]) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  await syncSearchProducts(container, productIds).catch((err: Error) =>
    logger.warn(`[flash-deal] search sync failed: ${err.message}`),
  );
  await recordPricePoints(container, productIds).catch((err: Error) =>
    logger.warn(`[flash-deal] price history failed: ${err.message}`),
  );
  await revalidateProducts(container, productIds);
}
