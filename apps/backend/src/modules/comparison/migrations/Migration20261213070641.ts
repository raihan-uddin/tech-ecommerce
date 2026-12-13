import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261213070641 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "comparison" drop constraint if exists "comparison_product_a_id_product_b_id_unique";`,
    );
    this.addSql(
      `create table if not exists "comparison" ("id" text not null, "product_a_id" text not null, "product_b_id" text not null, "verdict" jsonb not null, "author_name" text not null, "author_url" text null, "published" boolean not null default false, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "comparison_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_comparison_deleted_at" ON "comparison" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_comparison_product_a_id_product_b_id_unique" ON "comparison" ("product_a_id", "product_b_id") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "comparison" cascade;`);
  }
}
