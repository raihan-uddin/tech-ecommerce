import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// When a shared package link was last opened (issue 1589), for the cleanup job. Additive: one
// nullable column (null = not opened since it was made, so the job counts from `created_at`).
// Rows that already exist start at the time this migration runs, not at their creation, so no
// existing link can be deleted sooner than a full period after the deploy. Down removes the column.
export class Migration20261224100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "shared_package" add column if not exists "last_viewed_at" timestamptz null;`,
    );
    this.addSql(
      `update "shared_package" set "last_viewed_at" = now() where "last_viewed_at" is null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "shared_package" drop column if exists "last_viewed_at";`);
  }
}
