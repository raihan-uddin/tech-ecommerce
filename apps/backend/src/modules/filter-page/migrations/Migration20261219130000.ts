import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// An attribute page keeps its address (issue 859 review): the slug is stored on the row when the
// page is made, instead of being derived from the attribute's key and unit on every read.
// Additive. Existing attribute pages get the address they have today (`attributePageSlug` in
// src/lib/filter-pages.ts: value + unit for a number with a letter unit, else key-value).
// A unique index then keeps two live pages of one category off the same address.
export class Migration20261219130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "filter_page" add column if not exists "slug" text null;`);
    // The attribute table belongs to another module, which a fresh database migrates later (and
    // then there are no pages to fill). When two pages of a category would get the same address,
    // the oldest keeps it (as the shop shows today) and the others stay null, with a notice.
    this.addSql(`
      do $$
      declare skipped integer;
      begin
        if to_regclass('attribute') is null then return; end if;
        with derived as (
          select fp."id", fp."category_id", fp."created_at",
            nullif(trim(both '-' from regexp_replace(lower(
              case
                when a."unit" ~ '^[A-Za-z]{1,8}$' and trim(fp."attribute_value") ~ '^-?[0-9]+(\\.[0-9]+)?$'
                  then trim_scale(trim(fp."attribute_value")::numeric)::text || lower(a."unit")
                else a."key" || '-' || fp."attribute_value"
              end), '[^a-z0-9]+', '-', 'g')), '') as "slug"
          from "filter_page" fp join "attribute" a on a."id" = fp."attribute_id"
          where fp."slug" is null and fp."attribute_id" is not null and fp."deleted_at" is null
        ),
        ranked as (
          select d.*, row_number() over (partition by d."category_id", d."slug" order by d."created_at", d."id") as "n"
          from derived d where d."slug" is not null
            and not exists (
              select 1 from "filter_page" o
              where o."category_id" = d."category_id" and o."slug" = d."slug" and o."deleted_at" is null
            )
        )
        update "filter_page" fp set "slug" = r."slug" from ranked r where r."id" = fp."id" and r."n" = 1;
        select count(*) into skipped from "filter_page"
          where "slug" is null and "attribute_id" is not null and "deleted_at" is null;
        if skipped > 0 then
          raise notice 'filter_page: % attribute page(s) left without a stored slug (address taken by an older page)', skipped;
        end if;
      end $$;`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_filter_page_category_id_slug_unique" ON "filter_page" ("category_id", "slug") WHERE deleted_at IS NULL AND slug IS NOT NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_filter_page_category_id_slug_unique";`);
    this.addSql(`alter table if exists "filter_page" drop column if exists "slug";`);
  }
}
