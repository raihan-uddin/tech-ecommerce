import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { loadClient } from "../lib/client";
import { seedRoles } from "../lib/rbac/seed-roles";
import { seedSettings } from "../lib/settings/seed-settings";
import { seedStore } from "../lib/seed-store";

/**
 * `CLIENT=<id> pnpm --filter @technova/backend seed` (#275). Validates clients/<id>/client.json
 * before any write, then creates whatever store set-up is missing. Safe to re-run.
 */
export default async function seedStoreScript({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const client = await loadClient(); // throws on a missing CLIENT or an invalid client.json: no writes
  const result = await seedStore(container, client);

  logger.info(
    result.created.length
      ? `Seeded ${client.id}: created ${result.created.join(", ")}`
      : `Seeded ${client.id}: nothing to do (already set up)`,
  );

  // Business details and store rules (#367): first values only, never overwritten.
  const settings = await seedSettings(container, client);
  logger.info(`Settings: created ${settings.created.join(", ") || "none (already set)"}`);
  // Not a secret (it is sent by every browser), but environment-specific: put it in the
  // storefront's env for this installation.
  logger.info(`Publishable key (MEDUSA_PUBLISHABLE_KEY): ${result.publishableKey}`);

  // Staff roles (#282). Run after `user:bootstrap` so the first admin becomes the Owner.
  const roles = await seedRoles(container);
  logger.info(
    `Roles: created ${roles.created.join(", ") || "none"}; updated ${roles.updated.join(", ") || "none"}`,
  );
  logger.info(
    roles.ownerAssigned
      ? `Owner role given to the first admin: ${roles.ownerAssigned}`
      : "Owner: unchanged (already set, or no admin user yet: run user:bootstrap, then seed again)",
  );
}
