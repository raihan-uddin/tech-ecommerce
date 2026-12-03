import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203100008 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "audit_entry" ("id" text not null, "actor_user_id" text null, "actor_role" text null, "breakglass" boolean not null default false, "action" text not null, "entity_type" text not null, "entity_id" text null, "before" jsonb null, "after" jsonb null, "ip" text null, "user_agent" text null, "source" text check ("source" in ('medusa', 'payload', 'system')) not null default 'medusa', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "audit_entry_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_entry_deleted_at" ON "audit_entry" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_entry_created_at" ON "audit_entry" ("created_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_entry_entity_type_entity_id" ON "audit_entry" ("entity_type", "entity_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_audit_entry_actor_user_id" ON "audit_entry" ("actor_user_id") WHERE deleted_at IS NULL;`,
    );

    // Append-only (#294): the database refuses UPDATE and DELETE on audit entries, whoever asks.
    // (TRUNCATE, a deliberate admin action, is not a row operation and is not blocked.)
    this.addSql(
      `create or replace function "audit_entry_append_only"() returns trigger language plpgsql as $$ begin raise exception 'audit_entry is append-only'; end; $$;`,
    );
    this.addSql(`drop trigger if exists "audit_entry_append_only" on "audit_entry";`);
    this.addSql(
      `create trigger "audit_entry_append_only" before update or delete on "audit_entry" for each row execute function "audit_entry_append_only"();`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "audit_entry" cascade;`);
    this.addSql(`drop function if exists "audit_entry_append_only"();`);
  }
}
