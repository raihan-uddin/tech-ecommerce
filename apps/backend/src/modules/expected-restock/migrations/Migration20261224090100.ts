import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 319: expected restock records. A new table only; nothing existing changes.
// Renamed from Migration20261224090000: expected-restock and staff-rbac both used that name, and
// Medusa keeps one shared mikro_orm_migrations table, so whichever ran second was skipped. Both
// got a new name so a database that recorded the old one runs both again; each statement is
// idempotent, so that is safe whichever of the two had already run.
export class Migration20261224090100 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "expected_restock" ("id" text not null, "variant_id" text not null, "quantity" integer not null check ("quantity" > 0), "expected_date" text not null check ("expected_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'), "supplier_name" text null, "reference" text null, "status" text check ("status" in ('open', 'received', 'cancelled')) not null default 'open', "received_quantity" integer null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "expected_restock_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_expected_restock_variant_id" ON "expected_restock" ("variant_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_expected_restock_deleted_at" ON "expected_restock" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "expected_restock" cascade;`);
  }
}
