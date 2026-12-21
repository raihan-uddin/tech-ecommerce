import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Saved builder packages and quotations (issues 607, 225). Additive: two new tables and the
// quotation number sequence; down drops them.
export class Migration20261221143130 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "quotation" drop constraint if exists "quotation_number_unique";`,
    );
    this.addSql(
      `create table if not exists "quotation" ("id" text not null, "number" text not null, "customer_id" text not null, "title" text not null, "source" text check ("source" in ('builder', 'staff')) not null default 'builder', "saved_package_id" text null, "request_id" text null, "request" jsonb null, "lines" jsonb not null, "installation" jsonb null, "subtotal" integer not null, "total" integer not null, "currency_code" text not null default 'bdt', "locale" text check ("locale" in ('en', 'bn')) not null default 'en', "status" text check ("status" in ('quoted', 'accepted', 'cancelled')) not null default 'quoted', "quoted_at" timestamptz not null, "expires_at" timestamptz not null, "accepted_at" timestamptz null, "cart_id" text null, "pdf_file_id" text null, "created_by" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "quotation_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_quotation_deleted_at" ON "quotation" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_quotation_number_unique" ON "quotation" ("number") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_quotation_customer_id" ON "quotation" ("customer_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_quotation_saved_package_id" ON "quotation" ("saved_package_id") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "saved_package" ("id" text not null, "customer_id" text not null, "name" text not null, "builder" text check ("builder" in ('cctv')) not null default 'cctv', "request" jsonb not null, "total_at_save" integer not null, "lines_at_save" jsonb not null, "status_at_save" text check ("status_at_save" in ('ok', 'blocked', 'incomplete')) not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "saved_package_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_saved_package_deleted_at" ON "saved_package" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_saved_package_customer_id" ON "saved_package" ("customer_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(`CREATE SEQUENCE IF NOT EXISTS "quotation_no_seq";`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "quotation" cascade;`);

    this.addSql(`drop table if exists "saved_package" cascade;`);
    this.addSql(`drop sequence if exists "quotation_no_seq";`);
  }
}
