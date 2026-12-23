import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { syncCourierStatuses } from "../lib/courier-api/booking";

/**
 * Courier statuses (#468, #471): every 15 minutes, asks the couriers about parcels booked by API.
 * Calls no courier while no courier API is switched on.
 */
export default async function job(container: MedusaContainer) {
  const changed = await syncCourierStatuses(container);
  if (changed) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[courier] ${changed} parcel status(es) updated`);
  }
}

export const config = { name: "courier-status", schedule: "*/15 * * * *" };
