import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 517: the 404 log.
export class Migration20261214130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "not_found_hit" ("id" text not null, "path" text not null, "day" text not null, "count" integer not null default 1, "last_seen" timestamptz not null, "referrer" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "not_found_hit_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_not_found_hit_path_day_unique" ON "not_found_hit" ("path", "day") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_not_found_hit_day" ON "not_found_hit" ("day") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_not_found_hit_deleted_at" ON "not_found_hit" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "not_found_hit" cascade;`);
  }
}
