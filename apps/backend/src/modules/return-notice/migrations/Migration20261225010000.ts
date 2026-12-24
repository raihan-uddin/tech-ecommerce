import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 1835: what staff tell the customer about a return. A new table only; nothing existing
// changes. Down drops it with its messages. Generated from the model (`medusa db:generate
// return_notice`), so the model, this SQL and the snapshot agree.
export class Migration20261225010000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "return_notice" drop constraint if exists "return_notice_return_id_unique";`,
    );
    this.addSql(
      `create table if not exists "return_notice" ("id" text not null, "return_id" text not null, "message" text null, "finished_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "return_notice_pkey" primary key ("id"), constraint return_notice_message_check check (char_length(message) between 1 and 500));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_return_notice_deleted_at" ON "return_notice" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_return_notice_return_id_unique" ON "return_notice" ("return_id") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "return_notice" cascade;`);
  }
}
