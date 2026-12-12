import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Security review L5: a guest price alert sign-up no longer changes a waiting alert; another
// price is another alert. The guests' unique key gets the price.
export class Migration20261212160000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_price_alert_variant_id_email_unique";`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_price_alert_variant_id_email_target_amount_unique" ON "price_alert" ("variant_id", "email", "target_amount") WHERE status = 'active' AND customer_id IS NULL AND deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    // Back to one waiting guest alert per product and email: the oldest stays, later ones are
    // cancelled (the old key cannot hold them).
    this.addSql(
      `UPDATE "price_alert" a SET status = 'cancelled', updated_at = now() WHERE a.status = 'active' AND a.customer_id IS NULL AND a.deleted_at IS NULL AND EXISTS (SELECT 1 FROM "price_alert" b WHERE b.variant_id = a.variant_id AND b.email = a.email AND b.status = 'active' AND b.customer_id IS NULL AND b.deleted_at IS NULL AND (b.created_at, b.id) < (a.created_at, a.id));`,
    );
    this.addSql(`DROP INDEX IF EXISTS "IDX_price_alert_variant_id_email_target_amount_unique";`);
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_price_alert_variant_id_email_unique" ON "price_alert" ("variant_id", "email") WHERE status = 'active' AND customer_id IS NULL AND deleted_at IS NULL;`,
    );
  }
}
