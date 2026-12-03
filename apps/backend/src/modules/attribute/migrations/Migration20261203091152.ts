import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203091152 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "product_attribute_value" drop constraint if exists "product_attribute_value_product_id_attribute_id_unique";`,
    );
    this.addSql(
      `alter table if exists "category_attribute" drop constraint if exists "category_attribute_category_id_attribute_id_unique";`,
    );
    this.addSql(
      `alter table if exists "attribute" drop constraint if exists "attribute_key_unique";`,
    );
    this.addSql(
      `create table if not exists "attribute" ("id" text not null, "key" text not null, "label" jsonb not null, "type" text check ("type" in ('enum', 'enum_multi', 'number', 'boolean', 'text')) not null, "unit" text null, "options" jsonb null, "is_filter" boolean not null default false, "is_builder_attr" boolean not null default false, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "attribute_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_attribute_key_unique" ON "attribute" ("key") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_attribute_deleted_at" ON "attribute" ("deleted_at") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "category_attribute" ("id" text not null, "category_id" text not null, "attribute_id" text not null, "rank" integer not null default 0, "is_facet" boolean not null default true, "display" text check ("display" in ('checkbox', 'range')) not null default 'checkbox', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "category_attribute_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_category_attribute_attribute_id" ON "category_attribute" ("attribute_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_category_attribute_deleted_at" ON "category_attribute" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_category_attribute_category_id_attribute_id_unique" ON "category_attribute" ("category_id", "attribute_id") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "product_attribute_value" ("id" text not null, "product_id" text not null, "attribute_id" text not null, "value_text" text null, "value_list" text[] null, "value_number" numeric null, "value_bool" boolean null, "raw_value_number" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_attribute_value_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_attribute_value_attribute_id" ON "product_attribute_value" ("attribute_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_attribute_value_deleted_at" ON "product_attribute_value" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_product_attribute_value_product_id_attribute_id_unique" ON "product_attribute_value" ("product_id", "attribute_id") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `alter table if exists "category_attribute" add constraint "category_attribute_attribute_id_foreign" foreign key ("attribute_id") references "attribute" ("id") on update cascade;`,
    );

    this.addSql(
      `alter table if exists "product_attribute_value" add constraint "product_attribute_value_attribute_id_foreign" foreign key ("attribute_id") references "attribute" ("id") on update cascade;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "category_attribute" drop constraint if exists "category_attribute_attribute_id_foreign";`,
    );

    this.addSql(
      `alter table if exists "product_attribute_value" drop constraint if exists "product_attribute_value_attribute_id_foreign";`,
    );

    this.addSql(`drop table if exists "attribute" cascade;`);

    this.addSql(`drop table if exists "category_attribute" cascade;`);

    this.addSql(`drop table if exists "product_attribute_value" cascade;`);
  }
}
