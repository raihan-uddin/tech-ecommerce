import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203095157 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_user_role" drop constraint if exists "staff_user_role_user_id_unique";`,
    );
    this.addSql(
      `alter table if exists "staff_security" drop constraint if exists "staff_security_user_id_unique";`,
    );
    this.addSql(
      `alter table if exists "staff_role_permission" drop constraint if exists "staff_role_permission_role_id_permission_key_unique";`,
    );
    this.addSql(
      `alter table if exists "staff_role" drop constraint if exists "staff_role_key_unique";`,
    );
    this.addSql(
      `create table if not exists "staff_role" ("id" text not null, "key" text not null, "name" jsonb not null, "description" jsonb not null, "is_default" boolean not null default false, "base_role_key" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_role_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_staff_role_key_unique" ON "staff_role" ("key") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_role_deleted_at" ON "staff_role" ("deleted_at") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "staff_role_permission" ("id" text not null, "role_id" text not null, "permission_key" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_role_permission_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_role_permission_role_id" ON "staff_role_permission" ("role_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_role_permission_deleted_at" ON "staff_role_permission" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_staff_role_permission_role_id_permission_key_unique" ON "staff_role_permission" ("role_id", "permission_key") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "staff_security" ("id" text not null, "user_id" text not null, "disabled" boolean not null default false, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_security_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_staff_security_user_id_unique" ON "staff_security" ("user_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_security_deleted_at" ON "staff_security" ("deleted_at") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "staff_user_role" ("id" text not null, "user_id" text not null, "role_id" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "staff_user_role_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_staff_user_role_user_id_unique" ON "staff_user_role" ("user_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_user_role_role_id" ON "staff_user_role" ("role_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_staff_user_role_deleted_at" ON "staff_user_role" ("deleted_at") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `alter table if exists "staff_role_permission" add constraint "staff_role_permission_role_id_foreign" foreign key ("role_id") references "staff_role" ("id") on update cascade;`,
    );

    this.addSql(
      `alter table if exists "staff_user_role" add constraint "staff_user_role_role_id_foreign" foreign key ("role_id") references "staff_role" ("id") on update cascade;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "staff_role_permission" drop constraint if exists "staff_role_permission_role_id_foreign";`,
    );

    this.addSql(
      `alter table if exists "staff_user_role" drop constraint if exists "staff_user_role_role_id_foreign";`,
    );

    this.addSql(`drop table if exists "staff_role" cascade;`);

    this.addSql(`drop table if exists "staff_role_permission" cascade;`);

    this.addSql(`drop table if exists "staff_security" cascade;`);

    this.addSql(`drop table if exists "staff_user_role" cascade;`);
  }
}
