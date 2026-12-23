import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 438: payment gateway notifications, kept once each.
export class Migration20261224213347 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "payment_event" ("id" text not null, "provider" text not null, "event_hash" text not null, "reference" text not null, "payload" jsonb not null, "deliveries" integer not null default 1, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "payment_event_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_payment_event_provider_event_hash_unique" ON "payment_event" ("provider", "event_hash") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_payment_event_reference" ON "payment_event" ("reference") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_payment_event_deleted_at" ON "payment_event" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "payment_event" cascade;`);
  }
}
