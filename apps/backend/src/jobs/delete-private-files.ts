import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { retryPrivateFiles } from "../lib/private-files";
import { failureOf } from "../lib/db-failure";

/** Private files that could not be deleted at first (lib/private-files.ts, issue 1927). */
export default async function deletePrivateFilesJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const { deleted } = await retryPrivateFiles(container);
    if (deleted) logger.info(`[private files] deleted ${deleted} that had waited`);
  } catch (err) {
    logger.error(`[private files] the run failed: ${failureOf(err)}`);
  }
}

// Every hour, at a minute no other job uses.
export const config = { name: "delete-private-files", schedule: "23 * * * *" };
