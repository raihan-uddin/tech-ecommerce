import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { meiliConfig } from "../lib/search/meili";
import {
  alertRefused,
  reindexSearch,
  searchSettingsApplied,
  wantedSearchSettings,
} from "../lib/search/sync";
import { revalidateStorefront } from "../lib/settings/revalidate";

/**
 * Set when a rebuild ended well and the index still differed from these settings right after
 * it: a rebuild does not remove that difference, so it is not repeated every five minutes.
 */
let rebuiltFor: string | undefined;
/** The warning about it is logged once (it becomes an alert email, infra/scripts/log-alerts.sh). */
let warned = false;

/**
 * After an update that changes what search reads (issues 2103, 2104: the SKU, Bangla spellings),
 * the index is rebuilt without a step by hand: every five minutes the worker compares the
 * index's settings with its own and, when they differ, runs the full reindex. The index is
 * updated in place, so the shop keeps answering as before the update while the documents are
 * rewritten, 500 at a time; the new settings are written last, and from then on the new fields
 * and words are found for every product at once. A rebuild that fails or is stopped halfway
 * leaves the old settings, so the next round repeats it. A product that the search server
 * refuses is reported and does not hold the new settings back (issue 2199).
 */
export default async function searchSettingsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const cfg = meiliConfig();
  if (!cfg) return;
  try {
    const want = await wantedSearchSettings(container);
    if (await searchSettingsApplied(cfg, want)) {
      rebuiltFor = undefined;
      warned = false;
      return;
    }
    const key = JSON.stringify(want);
    if (rebuiltFor === key) {
      if (!warned)
        logger.warn("[search] the index settings still differ after a rebuild: not repeated");
      warned = true;
      return;
    }
    const r = await reindexSearch(container, cfg, { settingsLast: true });
    if (!(await searchSettingsApplied(cfg, want))) rebuiltFor = key;
    logger.info(`[search] settings changed: ${r.indexed} indexed, ${r.removed} removed`);
    alertRefused(logger, "rebuild after an update", r);
    // The storefront keeps the clean listings' index answers (#1274): drop them now.
    await revalidateStorefront(["listing"], logger);
  } catch (err) {
    logger.error(`[search] settings rebuild failed: ${(err as Error).message}`);
  }
}

export const config = { name: "search-settings", schedule: "*/5 * * * *" };
