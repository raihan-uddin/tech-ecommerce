import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Pending customer email changes (issue 789). Additive: one new table; down drops it.
export class Migration20261222130345 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "email_change_token" drop constraint if exists "email_change_token_token_hash_unique";`,
    );
    this.addSql(
      `create table if not exists "email_change_token" ("id" text not null, "customer_id" text not null, "token_hash" text not null, "old_email" text null, "new_email" text not null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "expires_at" timestamptz not null, "consumed_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "email_change_token_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_email_change_token_deleted_at" ON "email_change_token" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_email_change_token_token_hash_unique" ON "email_change_token" ("token_hash") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_email_change_token_customer_id" ON "email_change_token" ("customer_id") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "email_change_token" cascade;`);
  }
}
