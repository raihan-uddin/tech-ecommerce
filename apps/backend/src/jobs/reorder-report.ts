import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { runReorderReport } from "../lib/reorder-points";

/**
 * Daily reorder list (issue 316): every product whose stock is at or below its reorder point,
 * stored for the badge on Inventory → Stock by location. A run replaces the last list.
 */
export default async function reorderReportJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const report = await runReorderReport(container);
    logger.info(`[stock] reorder list: ${report.count} at or below their reorder point`);
  } catch (err) {
    logger.error(`[stock] reorder list failed: ${(err as Error).message}`);
  }
}

// 06:00 Asia/Dhaka (00:00 UTC), before the shop opens; the servers run in UTC.
export const config = { name: "reorder-report", schedule: "0 0 * * *" };
