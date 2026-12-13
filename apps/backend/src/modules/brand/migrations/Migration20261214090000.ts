import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// The brand page's own text (issue 164).
export class Migration20261214090000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "brand" add column if not exists "content" jsonb null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "brand" drop column if exists "content";`);
  }
}
