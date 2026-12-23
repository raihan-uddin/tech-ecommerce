import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// When a staff account's sessions were last ended (offboarding, #290). Additive and nullable.
export class Migration20261224090500 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_security" add column if not exists "sessions_revoked_at" timestamptz null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_security" drop column if exists "sessions_revoked_at";`,
    );
  }
}
