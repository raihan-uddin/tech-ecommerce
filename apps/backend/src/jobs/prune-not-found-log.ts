import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { NOT_FOUND_RETENTION_DAYS } from "../lib/not-found-log";
import { failureOf } from "../lib/db-failure";

type Pg = { raw: (sql: string, bindings?: unknown[]) => Promise<{ rowCount?: number }> };

/** Deletes 404 log rows older than the retention (issue 517). */
export async function pruneNotFoundLog(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now.getTime() - NOT_FOUND_RETENTION_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const r = await pg.raw(`delete from not_found_hit where day < ?`, [cutoff]);
  return r.rowCount ?? 0;
}

export default async function pruneNotFoundLogJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await pruneNotFoundLog(container);
    if (n) logger.info(`[404 log] pruned ${n} rows older than ${NOT_FOUND_RETENTION_DAYS} days`);
  } catch (err) {
    logger.error(`[404 log] prune failed: ${failureOf(err)}`);
  }
}

// 03:30 Asia/Dhaka (21:30 UTC); the servers run in UTC.
export const config = { name: "prune-not-found-log", schedule: "30 21 * * *" };
