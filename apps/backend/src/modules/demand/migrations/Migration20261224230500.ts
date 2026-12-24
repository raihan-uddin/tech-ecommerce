import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Open requests to delete an account (issue 223). Additive: one new, empty table; down drops it
// (and with it the open requests).
export class Migration20261224230500 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "account_deletion_request" ("id" text not null, "customer_id" text not null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "account_deletion_request_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_account_deletion_request_deleted_at" ON "account_deletion_request" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_account_deletion_request_customer_id_unique" ON "account_deletion_request" ("customer_id") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "account_deletion_request" cascade;`);
  }
}
