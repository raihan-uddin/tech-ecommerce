import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// The staff sign-in log (issue 288), deleted after 180 days. A new table; nothing existing changes.
export class Migration20261224170433 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "staff_sign_in_log" ("id" text not null, "action" text not null, "user_id" text null, "email_hash" text null, "detail" text null, "ip" text null, "user_agent" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_sign_in_log_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_sign_in_log_created_at" ON "staff_sign_in_log" ("created_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_sign_in_log_user_id" ON "staff_sign_in_log" ("user_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_sign_in_log_deleted_at" ON "staff_sign_in_log" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "staff_sign_in_log" cascade;`);
  }
}
