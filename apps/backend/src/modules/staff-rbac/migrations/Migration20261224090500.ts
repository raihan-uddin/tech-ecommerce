import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// When a staff account's sessions were last ended (offboarding, #290). Additive and nullable.
// Renamed from Migration20261224090000: expected-restock and staff-rbac both used that name, and
// Medusa keeps one shared mikro_orm_migrations table, so whichever ran second was skipped. Both
// got a new name so a database that recorded the old one runs both again; each statement is
// idempotent, so that is safe whichever of the two had already run.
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
