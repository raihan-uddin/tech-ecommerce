import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { PHONEPASS } from "../modules/auth-phonepass/policy";

/**
 * A sign-up makes the phone login first and the customer account second. A login whose account
 * was never made (the page was closed, the connection dropped) is deleted after this many days,
 * so the number can sign up again (issue 2164).
 */
export const UNFINISHED_SIGNUP_DAYS = 1;

/** Logins deleted per round, and rounds per run: one run never works for long. */
export const UNFINISHED_SIGNUP_BATCH = 100;
const MAX_ROUNDS = 50;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: { id: string }[] }>;
};

/**
 * Deletes phone logins made before the retention that belong to nobody, and returns how many.
 * Never deleted, however old: a login with anything in `app_metadata` (a customer's, a staff
 * user's), and one that has another way to sign in attached (Google, email). The password of a
 * login that stays is never changed.
 */
export async function pruneUnfinishedSignups(
  container: MedusaContainer,
  now = new Date(),
  batch = UNFINISHED_SIGNUP_BATCH,
) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const auth = container.resolve(Modules.AUTH);
  const cutoff = new Date(now.getTime() - UNFINISHED_SIGNUP_DAYS * 86_400_000);
  let deleted = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { rows } = await pg.raw(
      `select a.id from auth_identity a
        where a.created_at < ?
          and a.deleted_at is null
          and (a.app_metadata is null or a.app_metadata in ('{}'::jsonb, 'null'::jsonb))
          and exists (
            select 1 from provider_identity p
             where p.auth_identity_id = a.id and p.provider = ?)
          and not exists (
            select 1 from provider_identity p
             where p.auth_identity_id = a.id and p.provider <> ?)
        order by a.created_at
        limit ?`,
      [cutoff, PHONEPASS, PHONEPASS, batch],
    );
    if (!rows.length) break;
    await auth.deleteAuthIdentities(rows.map((r) => r.id));
    deleted += rows.length;
    if (rows.length < batch) break;
  }
  return deleted;
}

export default async function pruneUnfinishedSignupsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await pruneUnfinishedSignups(container);
    if (n) {
      logger.info(
        `[sign-up] deleted ${n} phone logins without an account, older than ${UNFINISHED_SIGNUP_DAYS} day`,
      );
    }
  } catch (err) {
    logger.error(`[sign-up] clean-up of unfinished sign-ups failed: ${(err as Error).message}`);
  }
}

// 03:55 Asia/Dhaka (21:55 UTC); the servers run in UTC.
export const config = { name: "prune-unfinished-signups", schedule: "55 21 * * *" };
