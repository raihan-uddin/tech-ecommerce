import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { syncAccessGroup } from "../lib/staff/cf-access";

/**
 * Nightly Cloudflare Access staff sync (owner, 18 Dec): takes out invites that expired and
 * repairs anything a failed sync left behind. 04:15 Asia/Dhaka (22:15 UTC). Idempotent.
 */
export default async function staffAccessSyncJob(container: MedusaContainer) {
  const outcome = await syncAccessGroup(container);
  if (outcome !== "not_configured") {
    container.resolve(ContainerRegistrationKeys.LOGGER).info(`[staff] access sync: ${outcome}`);
  }
}

export const config = { name: "staff-access-sync", schedule: "15 22 * * *" };
