import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Whether a role must sign in with two-factor authentication (issue 289): off for every role. The
// change waits at most 3 seconds for its lock: every admin request reads this table, and would
// queue behind it. When it gives up, the deploy stops here and can be run again.
export class Migration20261225060000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`set local lock_timeout = '3s';`);
    this.addSql(
      `alter table if exists "staff_role" add column if not exists "mfa_required" boolean not null default false;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`set local lock_timeout = '3s';`);
    this.addSql(`alter table if exists "staff_role" drop column if exists "mfa_required";`);
  }
}
