import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203104706 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_invite_role" drop constraint if exists "staff_invite_role_invite_id_unique";`,
    );
    this.addSql(
      `create table if not exists "staff_invite_role" ("id" text not null, "invite_id" text not null, "email" text not null, "role_key" text not null, "invited_by" text null, "invited_by_role" text null, "accepted_user_id" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_invite_role_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_staff_invite_role_invite_id_unique" ON "staff_invite_role" ("invite_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_invite_role_deleted_at" ON "staff_invite_role" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "staff_invite_role" cascade;`);
  }
}
