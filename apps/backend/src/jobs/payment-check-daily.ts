import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { checkCounts, pruneChecks } from "../lib/payments/payment-checks";

export const KEEP_PAYMENT_CHECKS_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Once a day (issue 521): what became of the payments that were started, and the clean-up. */
export default async function job(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const counts = await checkCounts(new Date(Date.now() - DAY_MS));
  if (counts.length) {
    logger.info(
      `[payment check] last 24 hours: ` +
        counts.map((c) => `${c.gateway} ${c.state} ${c.count}`).join(", "),
    );
  }
  const deleted = await pruneChecks(new Date(Date.now() - KEEP_PAYMENT_CHECKS_DAYS * DAY_MS));
  if (deleted)
    logger.info(`[payment check] ${deleted} closed payment(s) older than 90 days deleted`);
}

// 09:47 Asia/Dhaka (03:47 UTC); the servers run in UTC.
export const config = { name: "payment-check-daily", schedule: "47 3 * * *" };
