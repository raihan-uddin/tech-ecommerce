import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { PHONEPASS } from "../modules/auth-phonepass/policy";
import { failureOf } from "../lib/db-failure";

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

/** Nothing is stored on the login: no customer, no staff user. Checked twice below. */
const NOBODYS = `(a.app_metadata is null or a.app_metadata in ('{}'::jsonb, 'null'::jsonb))`;

/**
 * Deletes phone logins made before the retention that belong to nobody, and returns how many.
 * Never deleted, however old: a login with anything in `app_metadata` (a customer's, a staff
 * user's), and one that has another way to sign in attached (Google, email). The password of a
 * login that stays is never changed.
 *
 * One statement checks and deletes: the outer conditions are checked again on a row that changed
 * while the statement waited for it, so a sign-up that is finished at that moment keeps its
 * login. The login's rows in `provider_identity` go with it (`on delete cascade` in the auth
 * module's migration).
 */
export async function pruneUnfinishedSignups(
  container: MedusaContainer,
  now = new Date(),
  batch = UNFINISHED_SIGNUP_BATCH,
) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now.getTime() - UNFINISHED_SIGNUP_DAYS * 86_400_000);
  let deleted = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { rows } = await pg.raw(
      `delete from auth_identity a
        where a.id in (
          select c.id from auth_identity c
           where c.created_at < ?
             and c.deleted_at is null
             and ${NOBODYS.replaceAll("a.", "c.")}
             and exists (
               select 1 from provider_identity p
                where p.auth_identity_id = c.id and p.provider = ?)
             and not exists (
               select 1 from provider_identity p
                where p.auth_identity_id = c.id and p.provider <> ?)
           order by c.created_at
           limit ?)
          and a.deleted_at is null
          and ${NOBODYS}
       returning a.id`,
      [cutoff, PHONEPASS, PHONEPASS, batch],
    );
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
    logger.error(`[sign-up] clean-up of unfinished sign-ups failed: ${failureOf(err)}`);
  }
}

// 03:55 Asia/Dhaka (21:55 UTC); the servers run in UTC.
export const config = { name: "prune-unfinished-signups", schedule: "55 21 * * *" };
