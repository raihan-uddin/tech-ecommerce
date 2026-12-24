import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { queueReviewRequests } from "../lib/email/review-request";

/**
 * Review requests (issue 559): every hour, orders delivered the set number of days ago (Settings
 * → Notifications → Review request, 3 by default) get one email asking for a product review.
 * Safe to run again: an order that was asked is never asked twice.
 */
export default async function job(container: MedusaContainer) {
  const queued = await queueReviewRequests(container);
  if (queued) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[reviews] ${queued} review request(s) queued`);
  }
}

export const config = { name: "review-requests", schedule: "20 * * * *" };
