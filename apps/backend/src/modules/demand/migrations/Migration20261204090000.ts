import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/** Stock alert status `failed`: the back-in-stock email could not be sent (#496). */
export class Migration20261204090000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "stock_alert" drop constraint if exists "stock_alert_status_check";`,
    );
    this.addSql(
      `alter table if exists "stock_alert" add constraint "stock_alert_status_check" check ("status" in ('active', 'sending', 'notified', 'failed', 'cancelled'));`,
    );
  }

  override async down(): Promise<void> {
    // The old constraint has no `failed`: those alerts go back to waiting.
    this.addSql(`update "stock_alert" set "status" = 'active' where "status" = 'failed';`);
    this.addSql(
      `alter table if exists "stock_alert" drop constraint if exists "stock_alert_status_check";`,
    );
    this.addSql(
      `alter table if exists "stock_alert" add constraint "stock_alert_status_check" check ("status" in ('active', 'sending', 'notified', 'cancelled'));`,
    );
  }
}
