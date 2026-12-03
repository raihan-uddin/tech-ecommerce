import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { loadClient } from "../lib/client";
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
  // Not a secret (it is sent by every browser), but environment-specific: put it in the
  // storefront's env for this installation.
  logger.info(`Publishable key (MEDUSA_PUBLISHABLE_KEY): ${result.publishableKey}`);
}
