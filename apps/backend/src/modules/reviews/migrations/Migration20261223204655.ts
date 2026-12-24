import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 327: who a question was answered as, and whether it shows in the product FAQ. Additive.
// The check keeps the FAQ rule in the table: only a published question with an answer can be
// marked, whatever writes the row.
export class Migration20261223204655 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "product_question" add column if not exists "answered_by" text null, add column if not exists "show_in_faq" boolean not null default false;`,
    );
    this.addSql(
      `alter table if exists "product_question" add constraint product_question_faq_published_check check(not show_in_faq or (status = 'published' and answer is not null));`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "product_question" drop constraint if exists product_question_faq_published_check;`,
    );
    this.addSql(
      `alter table if exists "product_question" drop column if exists "answered_by", drop column if exists "show_in_faq";`,
    );
  }
}
