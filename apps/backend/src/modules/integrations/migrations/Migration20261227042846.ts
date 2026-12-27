import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Payments the check job asks the gateways about (#521): a new table only, nothing existing changes.
// `down` drops every open check with it, and a payment cannot start without the table: run it only
// after the older code is back.
export class Migration20261227042846 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "payment_check" ("id" text not null, "gateway" text not null, "mode" text not null, "reference" text not null, "cart_id" text null, "amount" numeric not null, "gateway_ids" jsonb not null, "state" text not null default 'waiting', "asks" integer not null default 0, "place_tries" integer not null default 0, "last_asked_at" timestamptz null, "next_check_at" timestamptz null, "emailed_at" timestamptz null, "raw_amount" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "payment_check_pkey" primary key ("id"), constraint payment_check_mode_check check (mode in ('sandbox', 'live')), constraint payment_check_state_check check (state in ('waiting', 'settled', 'not_paid', 'paid_without_order', 'unclear')), constraint payment_check_waiting_check check ((state = 'waiting') = (next_check_at is not null)), constraint payment_check_amount_check check (amount > 0), constraint payment_check_asks_check check (asks >= 0), constraint payment_check_place_tries_check check (place_tries >= 0));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_payment_check_deleted_at" ON "payment_check" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_payment_check_reference_unique" ON "payment_check" ("reference") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_payment_check_next_check_at" ON "payment_check" ("next_check_at") WHERE next_check_at is not null AND deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "payment_check" cascade;`);
  }
}
