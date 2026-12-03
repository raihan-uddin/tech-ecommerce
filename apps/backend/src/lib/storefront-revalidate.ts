import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { revalidateStorefront } from "./settings/revalidate";

/**
 * Stock and price changes reach the storefront at once (#737, ADR 0006): the affected
 * `product:<handle>` tags plus `listing` are revalidated through the same signed call as settings.
 * Changes are collected for a short moment, so a batch (the go-live stock count, a loader price
 * refresh) becomes a few calls instead of one per inventory level.
 */
export const REVALIDATE_DELAY_MS = 1000;
const MAX_TAGS = 100; // the storefront route accepts at most 100 tags per call

const pending = new Set<string>();
let timer: NodeJS.Timeout | null = null;
let logger: Logger | null = null;

/** Sends what is queued now (also used by tests). */
export async function flushRevalidation() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!pending.size || !logger) return;
  const handles = [...pending];
  pending.clear();
  for (let i = 0; i < handles.length; i += MAX_TAGS - 1) {
    const tags = ["listing", ...handles.slice(i, i + MAX_TAGS - 1).map((h) => `product:${h}`)];
    await revalidateStorefront(tags, logger);
  }
}

/** Queues the products' pages and the listings for revalidation. Never throws. */
export async function revalidateProducts(container: MedusaContainer, productIds: string[]) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return;
  logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const products = await container
      .resolve(Modules.PRODUCT)
      .listProducts({ id: ids }, { select: ["handle"], withDeleted: true });
    for (const p of products) if (p.handle) pending.add(p.handle);
  } catch (err) {
    logger.warn(`[revalidate] product lookup failed: ${(err as Error).message}`);
    return;
  }
  timer ??= setTimeout(() => void flushRevalidation(), REVALIDATE_DELAY_MS);
}
