import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";

export const KEEP_WEBHOOK_EVENTS_DAYS = 90;

/**
 * Inbound events (#438): once a day, deletes stored events (courier callbacks, payment
 * notifications) not touched for 90 days. Its own job, so it runs whatever else fails.
 */
export default async function job(container: MedusaContainer) {
  const before = new Date(Date.now() - KEEP_WEBHOOK_EVENTS_DAYS * 24 * 60 * 60 * 1000);
  const deleted = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .pruneInboundEvents(before);
  if (deleted) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[webhook-events] ${deleted} event(s) older than 90 days deleted`);
  }
}

export const config = { name: "webhook-events-prune", schedule: "40 3 * * *" };
