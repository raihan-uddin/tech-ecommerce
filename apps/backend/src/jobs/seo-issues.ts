import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { runSeoIssuesReport, withIssuesLock } from "../lib/seo-issues";

/** Nightly SEO issues report (issue 529). A finished run replaces the stored snapshot. */
export default async function seoIssuesJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const done = await withIssuesLock(() =>
      runSeoIssuesReport(container, { user_id: null, role: null }),
    );
    if (!done) {
      logger.info("[seo] issues report skipped: one is already running");
      return;
    }
    logger.info(`[seo] issues report ${done.last_outcome}: ${done.total} issues`);
  } catch (err) {
    logger.error(`[seo] issues report failed: ${(err as Error).message}`);
  }
}

// 03:45 Asia/Dhaka (21:45 UTC). 21:30 UTC is the 404-log prune, so this runs 15 minutes later.
export const config = { name: "seo-issues", schedule: "45 21 * * *" };
