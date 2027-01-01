import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * One live account per mobile number, in the database (issue 2387). The store and admin guards
 * check a number before they save it (lib/phonepass.ts); this index also refuses the second of
 * two saves at the same moment. Guests (`has_account` false) may share a number: every guest
 * checkout makes one. Erased customers have no phone. Numbers are compared as stored: every writer
 * stores a Bangladesh mobile as 01XXXXXXXXX (lib/customer-phone.ts, lib/phonepass.ts).
 *
 * A clash is answered 409 `phone_taken` by the error handler (lib/phone-clash.ts `isPhoneClash`).
 * Undo: `DROP INDEX IF EXISTS "IDX_customer_phone_account_unique";` (docs/runbooks/deploy.md).
 */
export const PHONE_INDEX = "IDX_customer_phone_account_unique";
export const LIVE_ACCOUNT_WITH_PHONE =
  "has_account = true and deleted_at is null and phone is not null and phone <> ''";

type Trx = { raw(sql: string): Promise<{ rows: Record<string, unknown>[] }> };
type Pg = { transaction<T>(work: (trx: Trx) => Promise<T>): Promise<T> };

/** Thrown while numbers are shared: counts and customer ids only, never a number. */
export class SharedPhonesError extends Error {}

/**
 * Creates the index, or stops with the shared numbers' customer ids and changes nothing. Harmless
 * when it runs again. The customer table is locked against writes (reads go on) from the check to
 * the end, so no duplicate can be saved in between; a lock that does not come within 5 seconds
 * stops it, and the next `db:migrate` tries again.
 */
export async function createPhoneIndex(container: MedusaContainer): Promise<void> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  await pg.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '5s'`);
    await trx.raw(`lock table customer in share mode`);
    const { rows } = await trx.raw(
      `select string_agg(id, ', ' order by id) as ids from customer
        where ${LIVE_ACCOUNT_WITH_PHONE} group by phone having count(*) > 1 order by 1`,
    );
    if (rows.length) {
      throw new SharedPhonesError(
        `[customers] ${rows.length} mobile number(s) belong to more than one live account ` +
          `(customer ids, one group each: ${rows.map((r) => r.ids).join(" | ")}). ` +
          `Nothing was changed: decide each with the owner, then run db:migrate again.`,
      );
    }
    await trx.raw(
      `create unique index if not exists "${PHONE_INDEX}" on customer (phone)
        where ${LIVE_ACCOUNT_WITH_PHONE}`,
    );
  });
}
