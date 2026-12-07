import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 1095: a signed-in customer's "Notify me" was dropped when a guest row with the same email
// already waited, because one active alert was allowed per variant and email. Now a guest waits
// once per variant and email, and a customer once per variant and account. The old index is
// stricter than both, so existing rows satisfy the new ones.
export class Migration20261207120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_stock_alert_variant_id_email_unique";`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_stock_alert_variant_id_email_unique" ON "stock_alert" ("variant_id", "email") WHERE status = 'active' AND customer_id IS NULL AND deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_stock_alert_variant_id_customer_id_unique" ON "stock_alert" ("variant_id", "customer_id") WHERE status = 'active' AND customer_id IS NOT NULL AND deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    // Back to one active alert per variant and email: keep the oldest of each pair.
    this.addSql(
      `UPDATE "stock_alert" s SET "status" = 'cancelled' WHERE s."status" = 'active' AND s."deleted_at" IS NULL AND EXISTS (SELECT 1 FROM "stock_alert" o WHERE o."variant_id" = s."variant_id" AND o."email" = s."email" AND o."status" = 'active' AND o."deleted_at" IS NULL AND (o."created_at", o."id") < (s."created_at", s."id"));`,
    );
    this.addSql(`DROP INDEX IF EXISTS "IDX_stock_alert_variant_id_customer_id_unique";`);
    this.addSql(`DROP INDEX IF EXISTS "IDX_stock_alert_variant_id_email_unique";`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_stock_alert_variant_id_email_unique" ON "stock_alert" ("variant_id", "email") WHERE status = 'active' AND deleted_at IS NULL;`,
    );
  }
}
