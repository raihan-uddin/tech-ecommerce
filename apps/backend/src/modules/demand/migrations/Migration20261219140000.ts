import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Contact tickets (#851). Additive: one row per contact-form message, plus the number sequence.
export class Migration20261219140000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "contact_ticket" ("id" text not null, "ticket_number" text not null, "name" text not null, "phone" text null, "email" text null, "topic" text check ("topic" in ('order', 'product', 'warranty', 'other')) null, "order_number" text null, "message" text not null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "status" text check ("status" in ('open', 'in_progress', 'closed')) not null default 'open', "staff_note" text null, "attachment_key" text null, "attachment_name" text null, "attachment_mime" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "contact_ticket_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_contact_ticket_number" ON "contact_ticket" ("ticket_number") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_contact_ticket_status" ON "contact_ticket" ("status") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_contact_ticket_deleted_at" ON "contact_ticket" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(`CREATE SEQUENCE IF NOT EXISTS "contact_ticket_no_seq";`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "contact_ticket" cascade;`);
    this.addSql(`drop sequence if exists "contact_ticket_no_seq";`);
  }
}
