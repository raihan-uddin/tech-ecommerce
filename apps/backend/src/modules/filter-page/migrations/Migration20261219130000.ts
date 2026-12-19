import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// An attribute page keeps its address (issue 859 review): the slug is stored on the row when the
// page is made, instead of being derived from the attribute's key and unit on every read.
// Additive. Existing attribute pages get the address they have today (`attributePageSlug` in
// src/lib/filter-pages.ts: value + unit for a number with a letter unit, else key-value).
export class Migration20261219130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "filter_page" add column if not exists "slug" text null;`);
    // The attribute table belongs to another module, which a fresh database migrates later (and
    // then there are no pages to fill).
    this.addSql(`
      do $$ begin if to_regclass('attribute') is not null then
      update "filter_page" fp set "slug" = nullif(trim(both '-' from regexp_replace(lower(
        case
          when a."unit" ~ '^[A-Za-z]{1,8}$' and trim(fp."attribute_value") ~ '^-?[0-9]+(\\.[0-9]+)?$'
            then trim_scale(trim(fp."attribute_value")::numeric)::text || lower(a."unit")
          else a."key" || '-' || fp."attribute_value"
        end), '[^a-z0-9]+', '-', 'g')), '')
      from "attribute" a
      where a."id" = fp."attribute_id" and fp."slug" is null and fp."attribute_id" is not null;
      end if; end $$;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "filter_page" drop column if exists "slug";`);
  }
}
