import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 483: events staff enter about a parcel. One new, empty table; nothing else changes, so an
// older release runs on with it and needs no `down`. `down` drops everything staff entered.
export class Migration20261224233000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "shipment_event" ("id" text not null, "fulfillment_id" text not null, "status" text null, "branch" text null, "note" text null, "note_public" boolean not null default false, "happened_at" timestamptz not null, "created_by" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "shipment_event_pkey" primary key ("id"), constraint "shipment_event_status_check" check (status is null or status in ('at_hub', 'out_for_delivery', 'failed_attempt')), constraint "shipment_event_content_check" check (status is not null or note is not null), constraint "shipment_event_branch_check" check (branch is null or status is not null), constraint "shipment_event_public_check" check (note_public = false or note is not null), constraint "shipment_event_branch_length_check" check (branch is null or char_length(btrim(branch)) between 1 and 80), constraint "shipment_event_note_length_check" check (note is null or char_length(btrim(note)) between 1 and 500));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_shipment_event_fulfillment_id_happened_at" ON "shipment_event" ("fulfillment_id", "happened_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_shipment_event_deleted_at" ON "shipment_event" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "shipment_event" cascade;`);
  }
}
