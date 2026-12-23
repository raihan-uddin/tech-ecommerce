import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 327: who a question was answered as, and whether it shows in the product FAQ. Additive.
export class Migration20261223204655 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "product_question" add column if not exists "answered_by" text null, add column if not exists "show_in_faq" boolean not null default false;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "product_question" drop column if exists "answered_by", drop column if exists "show_in_faq";`,
    );
  }
}
