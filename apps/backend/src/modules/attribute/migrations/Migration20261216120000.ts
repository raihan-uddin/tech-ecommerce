import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Which way a number attribute is better on "X vs Y" pages (issue 194): "higher", "lower" or null.
export class Migration20261216120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "attribute" add column if not exists "better" text null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "attribute" drop column if exists "better";`);
  }
}
