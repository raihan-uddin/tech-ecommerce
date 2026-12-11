import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 905: price history, one row per change of a variant's calculated price.
export class Migration20261212120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "variant_price_point" ("id" text not null, "variant_id" text not null, "amount" integer not null, "recorded_at" timestamptz not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "variant_price_point_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_variant_price_point_variant_id_recorded_at" ON "variant_price_point" ("variant_id", "recorded_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_variant_price_point_deleted_at" ON "variant_price_point" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "variant_price_point" cascade;`);
  }
}
