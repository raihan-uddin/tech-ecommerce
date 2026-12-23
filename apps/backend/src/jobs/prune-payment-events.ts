import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { PAYMENT_EVENT_RETENTION_DAYS, prunePaymentEvents } from "../lib/payments/gateway-events";

/** Deletes kept payment notifications older than the retention (issue 438). */
export default async function prunePaymentEventsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await prunePaymentEvents(container);
    if (n) {
      logger.info(
        `[payments] pruned ${n} notifications older than ${PAYMENT_EVENT_RETENTION_DAYS} days`,
      );
    }
  } catch (err) {
    logger.error(`[payments] notification prune failed: ${(err as Error).message}`);
  }
}

// 03:40 Asia/Dhaka (21:40 UTC); the servers run in UTC.
export const config = { name: "prune-payment-events", schedule: "40 21 * * *" };
