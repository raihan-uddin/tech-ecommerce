import { Migration } from "@medusajs/framework/mikro-orm/migrations";
import { CONFIRM_EXISTING_CUSTOMERS_SQL } from "../confirm-existing";

// The confirmed flag of a customer's email (issue 1588). Additive: one new table; down drops it.
// The data step marks existing customers as confirmed (see confirm-existing.ts). It reads tables
// of other modules, which a database being set up for the first time may not have yet: it is
// skipped then (there are no customers to mark).
export class Migration20261224153000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "customer_email_confirmation" ("id" text not null, "customer_id" text not null, "email" text null, "confirmed_at" timestamptz null, "source" text check ("source" in ('google', 'email_change', 'link', 'order')) null, "token_hash" text null, "token_email" text null, "token_expires_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "customer_email_confirmation_pkey" primary key ("id"), constraint customer_email_confirmation_confirmed_check check (num_nulls(email, confirmed_at, source) in (0, 3)), constraint customer_email_confirmation_token_check check (num_nulls(token_hash, token_email, token_expires_at) in (0, 3)));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_customer_email_confirmation_deleted_at" ON "customer_email_confirmation" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_email_confirmation_customer_id_unique" ON "customer_email_confirmation" ("customer_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_email_confirmation_token_hash_unique" ON "customer_email_confirmation" ("token_hash") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `do $$ begin
         if to_regclass('public.customer') is not null and to_regclass('public."order"') is not null
            and to_regclass('public.auth_identity') is not null
            and to_regclass('public.provider_identity') is not null
            and to_regclass('public.email_change_token') is not null then
           ${CONFIRM_EXISTING_CUSTOMERS_SQL};
         end if;
       end $$;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "customer_email_confirmation" cascade;`);
  }
}
