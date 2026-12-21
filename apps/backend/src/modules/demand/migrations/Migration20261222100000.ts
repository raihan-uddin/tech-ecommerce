import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/** Stock alert `rearm_count` (issue 857): a re-armed alert's email gets a fresh send key. */
export class Migration20261222100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "stock_alert" add column if not exists "rearm_count" integer not null default 0;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "stock_alert" drop column if exists "rearm_count";`);
  }
}
