import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 316: reorder points. A new table only; nothing existing changes.
export class Migration20261224131600 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "reorder_point" ("id" text not null, "variant_id" text not null, "location_id" text null, "quantity" integer not null check ("quantity" >= 0), "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "reorder_point_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_reorder_point_variant_id" ON "reorder_point" ("variant_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_reorder_point_deleted_at" ON "reorder_point" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    // One point per variant and location; "all locations" (null) counts as one location.
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_reorder_point_variant_location_unique" ON "reorder_point" ("variant_id", coalesce("location_id", '')) WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "reorder_point" cascade;`);
  }
}
