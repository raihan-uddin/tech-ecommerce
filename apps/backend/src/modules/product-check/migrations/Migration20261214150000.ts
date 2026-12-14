import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261214150000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "product_check" ("id" text not null, "product_id" text not null, "reasons" jsonb not null, "note" text null, "status" text check ("status" in ('open', 'checked')) not null default 'open', "flagged_by" text null, "flagged_at" timestamptz not null, "checked_by" text null, "checked_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_check_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_product_check_product_id_unique" ON "product_check" ("product_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_check_status" ON "product_check" ("status") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_check_deleted_at" ON "product_check" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "product_check" cascade;`);
  }
}
