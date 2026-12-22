import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Product page spec table group (issue 1500): {key, label: {en, bn?}, rank} or null. Additive.
export class Migration20261222120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "attribute" add column if not exists "spec_group" jsonb null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "attribute" drop column if exists "spec_group";`);
  }
}
