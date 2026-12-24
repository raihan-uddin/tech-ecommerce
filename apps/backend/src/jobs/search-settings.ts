import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { meiliConfig } from "../lib/search/meili";
import { reindexSearch, searchSettingsApplied } from "../lib/search/sync";
import { revalidateStorefront } from "../lib/settings/revalidate";

/** One rebuild per start: a difference that a rebuild does not remove must not repeat it. */
let rebuilt = false;

/**
 * After an update that changes what search reads (issues 2103, 2104: the SKU, Bangla spellings),
 * the index is rebuilt without a step by hand: every five minutes the worker compares the
 * index's settings with its own and, when they differ, runs the full reindex once. The index is
 * updated in place, so the shop keeps answering: the new settings first, then the documents
 * 500 at a time; until a product's document is written it is found as before the update.
 */
export default async function searchSettingsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const cfg = meiliConfig();
  if (!cfg) return;
  try {
    if (await searchSettingsApplied(container, cfg)) return;
    if (rebuilt) {
      logger.warn("[search] the index settings still differ after a rebuild: not repeated");
      return;
    }
    rebuilt = true;
    const r = await reindexSearch(container);
    logger.info(`[search] settings changed: ${r.indexed} indexed, ${r.removed} removed`);
    // The storefront keeps the clean listings' index answers (#1274): drop them now.
    await revalidateStorefront(["listing"], logger);
  } catch (err) {
    logger.error(`[search] settings check failed: ${(err as Error).message}`);
  }
}

export const config = { name: "search-settings", schedule: "*/5 * * * *" };
