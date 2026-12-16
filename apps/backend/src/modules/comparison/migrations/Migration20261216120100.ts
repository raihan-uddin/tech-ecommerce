import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// The written content of an "X vs Y" page (issue 194, F-49): pros, cons, "Best for", badges,
// "Our verdict" and the author's role and description. Nullable: existing pages keep working.
export class Migration20261216120100 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "comparison" add column if not exists "content" jsonb null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "comparison" drop column if exists "content";`);
  }
}
