import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { meiliConfig } from "./search/meili";
import { reindexSearch } from "./search/sync";
import { revalidateProducts } from "./storefront-revalidate";

/**
 * A new `stock.in_stock_min` (#314) can change the state of any product: the search index stores
 * the state (listings sort and filter on it) and the storefront caches product pages, so both are
 * refreshed. Best effort, never throws: the nightly reindex and the storefront's cache lifetime
 * repair a miss.
 */
export async function refreshStockStates(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    if (meiliConfig()) await reindexSearch(container);
  } catch (err) {
    logger.warn(`[stock] reindex after a threshold change failed: ${(err as Error).message}`);
  }
  try {
    const products = await container
      .resolve(Modules.PRODUCT)
      .listProducts({ status: "published" }, { select: ["id"] });
    await revalidateProducts(
      container,
      products.map((p) => p.id),
    );
  } catch (err) {
    logger.warn(`[stock] revalidation after a threshold change failed: ${(err as Error).message}`);
  }
}
