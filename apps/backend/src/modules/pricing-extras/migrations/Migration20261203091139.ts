import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203091139 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "variant_price_info" drop constraint if exists "variant_price_info_variant_id_unique";`,
    );
    this.addSql(
      `alter table if exists "variant_cost" drop constraint if exists "variant_cost_variant_id_unique";`,
    );
    this.addSql(
      `create table if not exists "variant_cost" ("id" text not null, "variant_id" text not null, "cost_amount" integer not null, "source" text check ("source" in ('erp_import', 'manual', 'po_landed')) not null, "updated_by" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "variant_cost_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_variant_cost_variant_id_unique" ON "variant_cost" ("variant_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_variant_cost_deleted_at" ON "variant_cost" ("deleted_at") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "variant_price_info" ("id" text not null, "variant_id" text not null, "call_for_price" boolean not null default false, "card_amount" integer null, "price_updated_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "variant_price_info_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_variant_price_info_variant_id_unique" ON "variant_price_info" ("variant_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_variant_price_info_deleted_at" ON "variant_price_info" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "variant_cost" cascade;`);

    this.addSql(`drop table if exists "variant_price_info" cascade;`);
  }
}
