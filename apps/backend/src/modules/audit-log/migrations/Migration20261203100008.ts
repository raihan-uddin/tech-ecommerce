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

    // Append-only (#294): the database refuses UPDATE, DELETE and TRUNCATE on audit entries,
    // whoever asks. Only a session that sets `technova.audit_allow_truncate = on` may TRUNCATE:
    // the integration-test cleanup does (integration-tests/setup.js); production never does.
    this.addSql(
      `create or replace function "audit_entry_append_only"() returns trigger language plpgsql as $$ begin raise exception 'audit_entry is append-only'; end; $$;`,
    );
    this.addSql(`drop trigger if exists "audit_entry_append_only" on "audit_entry";`);
    this.addSql(
      `create trigger "audit_entry_append_only" before update or delete on "audit_entry" for each row execute function "audit_entry_append_only"();`,
    );
    this.addSql(
      `create or replace function "audit_entry_no_truncate"() returns trigger language plpgsql as $$ begin if current_setting('technova.audit_allow_truncate', true) = 'on' then return null; end if; raise exception 'audit_entry is append-only'; end; $$;`,
    );
    this.addSql(`drop trigger if exists "audit_entry_no_truncate" on "audit_entry";`);
    this.addSql(
      `create trigger "audit_entry_no_truncate" before truncate on "audit_entry" for each statement execute function "audit_entry_no_truncate"();`,
    );
  }

  override async down(): Promise<void> {
    // Never throw the audit log away by a rollback: refuse while it has entries.
    this.addSql(
      `do $$ begin if to_regclass('audit_entry') is not null and exists (select 1 from "audit_entry") then raise exception 'audit_entry has entries: refusing to drop the audit log'; end if; end $$;`,
    );
    this.addSql(`drop table if exists "audit_entry" cascade;`);
    this.addSql(`drop function if exists "audit_entry_append_only"();`);
    this.addSql(`drop function if exists "audit_entry_no_truncate"();`);
  }
}
