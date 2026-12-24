import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Inbound events (#438): one table for every outside service that calls the shop (courier
// callbacks first). A new table only, nothing existing changes.
export class Migration20261224221740 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "webhook_event" ("id" text not null, "source" text not null, "event_hash" text not null, "reference" text null, "payload" jsonb not null, "outcome" text null, "deliveries" integer not null default 1, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "webhook_event_pkey" primary key ("id"), constraint "webhook_event_outcome_check" check (outcome is null or outcome in ('updated', 'unchanged', 'unmatched', 'ignored', 'failed')));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_webhook_event_source_event_hash_unique" ON "webhook_event" ("source", "event_hash") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_webhook_event_reference" ON "webhook_event" ("reference") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_webhook_event_deleted_at" ON "webhook_event" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "webhook_event" cascade;`);
  }
}
