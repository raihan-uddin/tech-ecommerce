import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// The address the account's holder confirmed while signed in (issue 2112). Additive: one
// nullable column, empty for every existing row; down drops it (the proofs are then gone and
// are given again by confirming while signed in).
export class Migration20261225041200 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "customer_email_confirmation" add column if not exists "holder_email" text null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "customer_email_confirmation" drop column if exists "holder_email";`,
    );
  }
}
