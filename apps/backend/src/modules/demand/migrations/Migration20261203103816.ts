import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203103816 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "stock_alert" drop constraint if exists "stock_alert_variant_id_email_unique";`,
    );
    this.addSql(
      `create table if not exists "product_request" ("id" text not null, "variant_id" text null, "product_id" text null, "product_text" text null, "quantity" integer not null default 1, "customer_id" text null, "name" text not null, "phone" text not null, "email" text null, "note" text null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "status" text check ("status" in ('open', 'called', 'fulfilled', 'closed')) not null default 'open', "staff_note" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_request_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_request_deleted_at" ON "product_request" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_request_status" ON "product_request" ("status") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "stock_alert" ("id" text not null, "variant_id" text not null, "product_id" text not null, "customer_id" text null, "email" text not null, "phone" text null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "status" text check ("status" in ('active', 'sending', 'notified', 'cancelled')) not null default 'active', "notified_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "stock_alert_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_alert_deleted_at" ON "stock_alert" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_stock_alert_variant_id_email_unique" ON "stock_alert" ("variant_id", "email") WHERE status = 'active' AND deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_alert_variant_id_status" ON "stock_alert" ("variant_id", "status") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "product_request" cascade;`);

    this.addSql(`drop table if exists "stock_alert" cascade;`);
  }
}
