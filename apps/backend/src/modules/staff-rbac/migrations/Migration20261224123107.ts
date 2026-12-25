import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Staff sign-in lockout and password history (issue 288). Two new tables; nothing existing changes.
export class Migration20261224123107 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "staff_login_lock" ("id" text not null, "account_key" text not null, "network" text not null, "failures" integer not null default 0, "window_started_at" timestamptz not null, "locked_until" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_login_lock_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_staff_login_lock_account_key_network_unique" ON "staff_login_lock" ("account_key", "network") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_login_lock_deleted_at" ON "staff_login_lock" ("deleted_at") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "staff_password_history" ("id" text not null, "account_key" text not null, "password_hash" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_password_history_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_password_history_account_key" ON "staff_password_history" ("account_key") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_password_history_deleted_at" ON "staff_password_history" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "staff_login_lock" cascade;`);
    this.addSql(`drop table if exists "staff_password_history" cascade;`);
  }
}
