import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/** Runs `fn` while the database refuses every new activity log entry. */
export async function whileAuditRefused<T>(container: MedusaContainer, fn: () => Promise<T>) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  await pg.raw(`create or replace function test_refuse_audit() returns trigger language plpgsql
    as $$ begin raise exception 'the log could not be written'; end $$`);
  await pg.raw(`create trigger test_refuse_audit before insert on audit_entry
    for each row execute function test_refuse_audit()`);
  try {
    return await fn();
  } finally {
    await pg.raw(`drop trigger test_refuse_audit on audit_entry`);
  }
}
