import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { reindexSearch } from "../lib/search/sync";

/**
 * `CLIENT=<id> pnpm --filter @technova/backend search:reindex` (#161): applies the index settings
 * (with the client's synonyms) and rebuilds every product document. Idempotent; run after the
 * catalogue import and whenever the index may have missed events.
 */
export default async function searchReindex({ container }: ExecArgs) {
  const result = await reindexSearch(container);
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .info(`Search: indexed ${result.indexed} products, removed ${result.removed} stale documents`);
}
