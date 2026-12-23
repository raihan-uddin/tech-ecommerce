import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Builder leads (issue 610). Additive: one row per "Book site survey" / "Talk to an engineer"
// request, plus the request-number sequence.
export class Migration20261223100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "builder_lead" ("id" text not null, "lead_number" text not null, "kind" text check ("kind" in ('site_survey', 'engineer')) not null, "name" text not null, "phone" text not null, "area" text not null, "preferred_date" text null, "note" text null, "package" jsonb null, "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "status" text check ("status" in ('open', 'in_progress', 'closed')) not null default 'open', "staff_note" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "builder_lead_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_builder_lead_number" ON "builder_lead" ("lead_number") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_builder_lead_status" ON "builder_lead" ("status") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_builder_lead_deleted_at" ON "builder_lead" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(`CREATE SEQUENCE IF NOT EXISTS "builder_lead_no_seq";`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "builder_lead" cascade;`);
    this.addSql(`drop sequence if exists "builder_lead_no_seq";`);
  }
}
