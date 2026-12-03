import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203103426 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "integration_connector" drop constraint if exists "integration_connector_slug_unique";`,
    );
    this.addSql(
      `create table if not exists "integration_connector" ("id" text not null, "slug" text not null, "environment" text check ("environment" in ('sandbox', 'live')) not null default 'sandbox', "enabled" boolean not null default false, "settings" jsonb null, "credentials" text null, "last_test_at" timestamptz null, "last_test_ok" boolean null, "last_test_message" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "integration_connector_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_integration_connector_slug_unique" ON "integration_connector" ("slug") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_integration_connector_deleted_at" ON "integration_connector" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "integration_connector" cascade;`);
  }
}
