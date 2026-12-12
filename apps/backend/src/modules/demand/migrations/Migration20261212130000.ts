import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 905: price alerts ("tell me when the price drops to this"), shaped like stock alerts.
export class Migration20261212130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "price_alert" ("id" text not null, "variant_id" text not null, "product_id" text not null, "customer_id" text null, "email" text not null, "target_amount" integer not null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "status" text check ("status" in ('active', 'sending', 'notified', 'failed', 'cancelled')) not null default 'active', "notified_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "price_alert_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_price_alert_deleted_at" ON "price_alert" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_price_alert_variant_id_email_unique" ON "price_alert" ("variant_id", "email") WHERE status = 'active' AND customer_id IS NULL AND deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_price_alert_variant_id_customer_id_unique" ON "price_alert" ("variant_id", "customer_id") WHERE status = 'active' AND customer_id IS NOT NULL AND deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_price_alert_variant_id_status" ON "price_alert" ("variant_id", "status") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "price_alert" cascade;`);
  }
}
