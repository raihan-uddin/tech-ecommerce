import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 569: the Package Builder's anonymous daily counter. Additive; `down` drops the table.
export class Migration20261224120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "builder_metric" ("id" text not null, "day" text not null, "kind" text not null, "event" text not null, "count" integer not null default 1, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "builder_metric_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_builder_metric_day_kind_event_unique" ON "builder_metric" ("day", "kind", "event") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_builder_metric_deleted_at" ON "builder_metric" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "builder_metric" cascade;`);
  }
}
