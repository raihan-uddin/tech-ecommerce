import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Location scope (showroom / warehouse) on a staff user's role assignment (#752).
export class Migration20261217061501 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_user_role" add column if not exists "location_id" text null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "staff_user_role" drop column if exists "location_id";`);
  }
}
