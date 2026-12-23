import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 316: reorder points. A new table only; nothing existing changes. Generated from the
// model (`medusa db:generate reorder_point`), so the model, this SQL and the snapshot agree.
export class Migration20261224130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "reorder_point" drop constraint if exists "reorder_point_variant_id_unique";`,
    );
    this.addSql(
      `alter table if exists "reorder_point" drop constraint if exists "reorder_point_variant_id_location_id_unique";`,
    );
    this.addSql(
      `create table if not exists "reorder_point" ("id" text not null, "variant_id" text not null, "location_id" text null, "quantity" integer not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "reorder_point_pkey" primary key ("id"), constraint reorder_point_quantity_check check (quantity >= 0));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_reorder_point_deleted_at" ON "reorder_point" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_reorder_point_variant_id_location_id_unique" ON "reorder_point" ("variant_id", "location_id") WHERE deleted_at IS NULL AND location_id IS NOT NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_reorder_point_variant_id_unique" ON "reorder_point" ("variant_id") WHERE deleted_at IS NULL AND location_id IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "reorder_point" cascade;`);
  }
}
