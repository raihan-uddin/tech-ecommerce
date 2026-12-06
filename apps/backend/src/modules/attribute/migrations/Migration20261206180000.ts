import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/** Facet display `chip`: lens values render as pills (issue 969). */
export class Migration20261206180000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "category_attribute" drop constraint if exists "category_attribute_display_check";`,
    );
    this.addSql(
      `alter table if exists "category_attribute" add constraint "category_attribute_display_check" check ("display" in ('checkbox', 'range', 'chip'));`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`update "category_attribute" set "display" = 'checkbox' where "display" = 'chip';`);
    this.addSql(
      `alter table if exists "category_attribute" drop constraint if exists "category_attribute_display_check";`,
    );
    this.addSql(
      `alter table if exists "category_attribute" add constraint "category_attribute_display_check" check ("display" in ('checkbox', 'range'));`,
    );
  }
}
