import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Support access given by the Owner (issue 291). Additive: five nullable columns, set together or
// not at all, with an end at most 72 hours after the start. A row with support access is always
// `disabled`: only code that knows the columns lets that account in, so after a rollback of the
// release or of this migration the account is off.
export class Migration20261224233500 extends Migration {
  override async up(): Promise<void> {
    // Every admin request reads this table: give up rather than make them wait.
    this.addSql(`set local lock_timeout = '5s';`);
    this.addSql(
      `alter table if exists "staff_security" add column if not exists "support_started_at" timestamptz null, add column if not exists "support_ends_at" timestamptz null, add column if not exists "support_reason" text null, add column if not exists "support_granted_by" text null, add column if not exists "support_extras" text[] null;`,
    );
    this.addSql(
      `alter table if exists "staff_security" drop constraint if exists "staff_security_support_check";`,
    );
    this.addSql(
      `alter table if exists "staff_security" add constraint "staff_security_support_check" check (num_nulls(support_started_at, support_ends_at, support_reason, support_granted_by, support_extras) = 5 or (num_nulls(support_started_at, support_ends_at, support_reason, support_granted_by, support_extras) = 0 and disabled and support_ends_at > support_started_at and support_ends_at - support_started_at <= interval '72 hours' and char_length(support_reason) between 10 and 500));`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`set local lock_timeout = '5s';`);
    this.addSql(
      `alter table if exists "staff_security" drop constraint if exists "staff_security_support_check";`,
    );
    this.addSql(
      `alter table if exists "staff_security" drop column if exists "support_started_at", drop column if exists "support_ends_at", drop column if exists "support_reason", drop column if exists "support_granted_by", drop column if exists "support_extras";`,
    );
  }
}
