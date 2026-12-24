import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 1619: the guest lookup by tracking number (POST /store/orders/lookup) filters core's
// "fulfillment_label" on tracking_number, which core does not index. This is our own index on a
// core table (the first one): it lives here, with the couriers, and never in Medusa's migrations.
// Only an index, on live rows; no column or data changes. One row per parcel, so building it
// holds writes to the labels for a moment only.
export class Migration20261224101619 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_technova_fulfillment_label_tracking_number" ON "fulfillment_label" ("tracking_number") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_technova_fulfillment_label_tracking_number";`);
  }
}
