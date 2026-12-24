import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Support access given by the Owner (issue 291). Additive: five nullable columns, set together or
// not at all. Rolling back forgets a running access; Developer accounts are then off or on by the
// `disabled` column alone, as before.
export class Migration20261224233500 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_security" add column if not exists "support_started_at" timestamptz null, add column if not exists "support_ends_at" timestamptz null, add column if not exists "support_reason" text null, add column if not exists "support_granted_by" text null, add column if not exists "support_extras" text[] null;`,
    );
    this.addSql(
      `alter table if exists "staff_security" drop constraint if exists "staff_security_support_check";`,
    );
    this.addSql(
      `alter table if exists "staff_security" add constraint "staff_security_support_check" check (num_nulls(support_started_at, support_ends_at, support_reason, support_granted_by, support_extras) in (0, 5));`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_security" drop constraint if exists "staff_security_support_check";`,
    );
    this.addSql(
      `alter table if exists "staff_security" drop column if exists "support_started_at", drop column if exists "support_ends_at", drop column if exists "support_reason", drop column if exists "support_granted_by", drop column if exists "support_extras";`,
    );
  }
}
