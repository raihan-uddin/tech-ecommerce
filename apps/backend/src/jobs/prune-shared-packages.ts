import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordAuditWithRetry } from "../lib/audit/record";

/**
 * A shared package link (`/b/{code}`, issue 600) is deleted when nobody has opened it, or shared
 * the same package again, for this long (issue 1589; lead decision 24 Dec 2026). The owner may
 * change the period here.
 */
export const SHARED_PACKAGE_RETENTION_MONTHS = 12;

/** Rows deleted per statement, so one run never holds a long lock. */
export const SHARED_PACKAGE_PRUNE_BATCH = 500;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * Deletes shared packages last used before the retention (one never used: made before it), in
 * batches, and returns how many. A deleted code is a plain 404 afterwards. Two kinds of row are
 * never deleted, however old:
 * - one a stored quotation points at. `shared_package` has no foreign key: a quotation's PDF
 *   carries the link as its QR code, and that quotation and the link were made from one pricing,
 *   so they have the same lines and total;
 * - one that is a package a customer has saved (the same answers and parts).
 * A second run finds nothing to delete and writes nothing.
 */
export async function pruneSharedPackages(
  container: MedusaContainer,
  now = new Date(),
  batch = SHARED_PACKAGE_PRUNE_BATCH,
) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SHARED_PACKAGE_RETENTION_MONTHS);
  let deleted = 0;
  for (;;) {
    const { rows } = await pg.raw(
      `delete from shared_package
        where id in (
          select s.id from shared_package s
           where coalesce(s.last_viewed_at, s.created_at) < ?
             and not exists (
               select 1 from quotation q
                where q.deleted_at is null
                  and q.total = s.total_at_share and q.lines = s.lines_at_share)
             and not exists (
               select 1 from saved_package p
                where p.deleted_at is null and p.request = s.request)
           order by s.created_at
           limit ?
             for update of s skip locked)
       returning id`,
      [cutoff, batch],
    );
    deleted += rows.length;
    if (rows.length < batch) break;
  }
  if (deleted) {
    await recordAuditWithRetry(container, {
      actor: { user_id: null, role: null },
      action: "shared_package.prune",
      entity_type: "shared_package",
      after: {
        deleted,
        not_viewed_since: cutoff.toISOString(),
        retention_months: SHARED_PACKAGE_RETENTION_MONTHS,
      },
      source: "system",
    });
  }
  return deleted;
}

export default async function pruneSharedPackagesJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await pruneSharedPackages(container);
    if (n) {
      logger.info(
        `[shared packages] deleted ${n} not opened for ${SHARED_PACKAGE_RETENTION_MONTHS} months`,
      );
    }
  } catch (err) {
    logger.error(`[shared packages] prune failed: ${(err as Error).message}`);
  }
}

// 03:50 Asia/Dhaka (21:50 UTC); the servers run in UTC.
export const config = { name: "prune-shared-packages", schedule: "50 21 * * *" };
