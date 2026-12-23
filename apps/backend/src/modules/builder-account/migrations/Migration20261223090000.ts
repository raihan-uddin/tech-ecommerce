import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Read-only shared package links (issue 600). Additive: one new table; down drops it.
export class Migration20261223090000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "shared_package" ("id" text not null, "code" text not null, "fingerprint" text not null, "builder" text check ("builder" in ('cctv')) not null default 'cctv', "request" jsonb not null, "total_at_share" integer not null, "lines_at_share" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "shared_package_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_shared_package_code_unique" ON "shared_package" ("code") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_shared_package_fingerprint_unique" ON "shared_package" ("fingerprint") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_shared_package_deleted_at" ON "shared_package" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "shared_package" cascade;`);
  }
}
