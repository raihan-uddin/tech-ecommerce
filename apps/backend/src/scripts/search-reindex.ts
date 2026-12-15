import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { reindexSearch } from "../lib/search/sync";
import { revalidateStorefront } from "../lib/settings/revalidate";

/**
 * `CLIENT=<id> pnpm --filter @technova/backend search:reindex` (#161): applies the index settings
 * (with the client's synonyms) and rebuilds every product document. Idempotent; run after the
 * catalogue import and whenever the index may have missed events.
 */
export default async function searchReindex({ container }: ExecArgs) {
  const result = await reindexSearch(container);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  logger.info(
    `Search: indexed ${result.indexed} products, removed ${result.removed} stale documents`,
  );
  // The storefront caches the clean listings' index answers under `listing` (#1274): drop them now
  // instead of after the 10-minute safety net.
  await revalidateStorefront(["listing"], logger);
}
