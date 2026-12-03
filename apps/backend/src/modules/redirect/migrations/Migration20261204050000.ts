import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261204050000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "redirect" ("id" text not null, "from_path" text not null, "to_path" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "redirect_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_redirect_from_path_unique" ON "redirect" ("from_path") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_redirect_deleted_at" ON "redirect" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "redirect" cascade;`);
  }
}
