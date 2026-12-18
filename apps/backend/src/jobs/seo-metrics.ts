import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { runSeoMetrics } from "../lib/seo-metrics";

/**
 * Daily Search Console / Business Profile refresh (issue 587). Idempotent.
 * A missed or failed day keeps the previous numbers. Bing is not called.
 * 04:00 Asia/Dhaka (22:00 UTC). 21:00 is the search reindex, 21:30 is the 404 prune,
 * and 21:45 is left for the SEO issues report.
 */
export default async function seoMetricsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const outcome = await runSeoMetrics(container, fetch, { user_id: null, role: null });
    logger.info(`[seo] metrics refresh: ${outcome}`);
  } catch {
    logger.error("[seo] metrics refresh failed");
  }
}

export const config = { name: "seo-metrics", schedule: "0 22 * * *" };
