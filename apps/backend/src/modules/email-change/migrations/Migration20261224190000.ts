import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Addresses that asked for no more review or alert emails (issues 1738, 1718). Additive: one new,
// empty table; down drops it (and with it every stop that was asked for).
export class Migration20261224190000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "email_opt_out" ("id" text not null, "email_hash" text not null, "topic" text check ("topic" in ('reviews', 'alerts')) not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "email_opt_out_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_email_opt_out_deleted_at" ON "email_opt_out" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_email_opt_out_email_hash_topic_unique" ON "email_opt_out" ("email_hash", "topic") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "email_opt_out" cascade;`);
  }
}
