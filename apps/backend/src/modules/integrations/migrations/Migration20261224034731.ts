import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Courier status callbacks (#438, #856): a new table only, nothing existing changes.
export class Migration20261224034731 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "courier_webhook_event" ("id" text not null, "courier" text not null, "event_hash" text not null, "payload" jsonb not null, "outcome" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "courier_webhook_event_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_courier_webhook_event_event_hash_unique" ON "courier_webhook_event" ("event_hash") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_courier_webhook_event_deleted_at" ON "courier_webhook_event" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "courier_webhook_event" cascade;`);
  }
}
