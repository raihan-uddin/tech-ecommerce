import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { failureOf } from "../lib/db-failure";

type Pg = { raw: (sql: string, bindings?: unknown[]) => Promise<{ rowCount?: number }> };

/** Days a used or expired email-change link is kept (issue 1557; docs/privacy-data-map.md). */
export const EMAIL_CHANGE_RETENTION_DAYS = 30;

/**
 * Deletes email-change links (`email_change_token`) used or expired more than
 * `EMAIL_CHANGE_RETENTION_DAYS` ago. A pending link (not used, not expired) is never touched.
 */
export async function pruneEmailChangeTokens(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now.getTime() - EMAIL_CHANGE_RETENTION_DAYS * 86_400_000);
  const r = await pg.raw(
    `delete from email_change_token
      where coalesce(consumed_at, expires_at) < ?`,
    [cutoff],
  );
  return r.rowCount ?? 0;
}

/**
 * Clears confirm-your-email links (issue 1588) that expired unused: the token hash, the address
 * it was sent to and the expiry on `customer_email_confirmation`. An expired link can no longer
 * be used, so nothing of it is kept; a confirmed address on the same row stays.
 */
export async function clearExpiredEmailConfirmLinks(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const r = await pg.raw(
    `update customer_email_confirmation
        set token_hash = null, token_email = null, token_expires_at = null, updated_at = now()
      where token_expires_at < ?`,
    [now],
  );
  return r.rowCount ?? 0;
}

export default async function pruneEmailChangeTokensJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    await clearExpiredEmailConfirmLinks(container);
    const n = await pruneEmailChangeTokens(container);
    if (n) {
      logger.info(
        `[email change] pruned ${n} links older than ${EMAIL_CHANGE_RETENTION_DAYS} days`,
      );
    }
  } catch (err) {
    logger.error(`[email change] prune failed: ${failureOf(err)}`);
  }
}

// 03:40 Asia/Dhaka (21:40 UTC); the servers run in UTC.
export const config = { name: "prune-email-change-tokens", schedule: "40 21 * * *" };
