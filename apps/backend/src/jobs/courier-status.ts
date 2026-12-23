import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { syncCourierStatuses } from "../lib/courier-api/booking";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";

const KEEP_CALLBACKS_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Courier statuses (#468, #471): every 15 minutes, asks the couriers about parcels booked by API.
 * Calls no courier while no courier API is switched on. Stored courier callbacks older than 90
 * days are deleted here too.
 */
export default async function job(container: MedusaContainer) {
  const changed = await syncCourierStatuses(container);
  if (changed) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[courier] ${changed} parcel status(es) updated`);
  }
  await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .deleteCourierWebhookEvents({ created_at: { $lt: new Date(Date.now() - KEEP_CALLBACKS_MS) } });
}

export const config = { name: "courier-status", schedule: "*/15 * * * *" };
