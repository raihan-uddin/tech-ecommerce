import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Attribute-value filter pages, per-page SEO overrides and staff search-demand fields (issue 859).
// Additive: existing brand pages stay published, with a brand and no attribute.
export class Migration20261219120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "filter_page" alter column "brand_id" drop not null;`);
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "attribute_id" text null;`,
    );
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "attribute_value" text null;`,
    );
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "seo_title" jsonb null;`,
    );
    this.addSql(`alter table if exists "filter_page" add column if not exists "h1" jsonb null;`);
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "seo_description" jsonb null;`,
    );
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "published" boolean not null default true;`,
    );
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "target_query" text null;`,
    );
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "search_volume" integer null;`,
    );
    this.addSql(
      `alter table if exists "filter_page" add column if not exists "demand_notes" text null;`,
    );
    // The old unique index treats null brand ids as distinct, so it no longer guards brand pages
    // once brand_id may be null. Replace it with a partial index, and add one for attribute pages.
    this.addSql(`drop index if exists "IDX_filter_page_category_id_brand_id_unique";`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_filter_page_category_id_brand_id_unique" ON "filter_page" ("category_id", "brand_id") WHERE deleted_at IS NULL AND brand_id IS NOT NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_filter_page_category_attribute_value_unique" ON "filter_page" ("category_id", "attribute_id", "attribute_value") WHERE deleted_at IS NULL AND attribute_id IS NOT NULL;`,
    );
    this.addSql(
      `alter table if exists "filter_page" drop constraint if exists "filter_page_one_kind";`,
    );
    this.addSql(
      `alter table if exists "filter_page" add constraint "filter_page_one_kind" check (
        (brand_id is not null and attribute_id is null and attribute_value is null)
        or (brand_id is null and attribute_id is not null and attribute_value is not null)
      );`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "filter_page" drop constraint if exists "filter_page_one_kind";`,
    );
    this.addSql(`drop index if exists "IDX_filter_page_category_attribute_value_unique";`);
    this.addSql(`delete from "filter_page" where "brand_id" is null;`);
    this.addSql(
      `alter table if exists "filter_page" drop column if exists "demand_notes", drop column if exists "search_volume", drop column if exists "target_query", drop column if exists "published", drop column if exists "seo_description", drop column if exists "h1", drop column if exists "seo_title", drop column if exists "attribute_value", drop column if exists "attribute_id";`,
    );
    this.addSql(`alter table if exists "filter_page" alter column "brand_id" set not null;`);
    this.addSql(`drop index if exists "IDX_filter_page_category_id_brand_id_unique";`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_filter_page_category_id_brand_id_unique" ON "filter_page" ("category_id", "brand_id") WHERE deleted_at IS NULL;`,
    );
  }
}
