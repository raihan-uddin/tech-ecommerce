import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203103615 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "audit_entry" add column if not exists "actor_email" text null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "audit_entry" drop column if exists "actor_email";`);
  }
}
