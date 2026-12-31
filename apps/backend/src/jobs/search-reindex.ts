import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { meiliConfig } from "../lib/search/meili";
import { alertRefused, reindexSearch } from "../lib/search/sync";

/**
 * Nightly full search reindex (ADR 0007): repairs anything an event missed (brand, attribute or
 * price-info edits without a sync, a Meilisearch outage). Idempotent; skipped when search is
 * not configured.
 */
export default async function searchReindexJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  if (!meiliConfig()) return;
  try {
    const r = await reindexSearch(container);
    logger.info(`[search] nightly reindex: ${r.indexed} indexed, ${r.removed} removed`);
    alertRefused(logger, "nightly reindex", r);
  } catch (err) {
    logger.error(`[search] nightly reindex failed: ${(err as Error).message}`);
  }
}

// 03:00 Asia/Dhaka (21:00 UTC); the servers run in UTC.
export const config = { name: "search-reindex", schedule: "0 21 * * *" };
