import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Private files that still have to be deleted (issue 1927). Additive: one new, empty table.
// `down` drops the list, the only record of files that still wait: let the job
// `delete-private-files` empty it first (`select count(*) from private_file_deletion` is 0).
export class Migration20261225020000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "private_file_deletion" ("id" text not null, "file_key" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "private_file_deletion_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_private_file_deletion_deleted_at" ON "private_file_deletion" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_private_file_deletion_file_key_unique" ON "private_file_deletion" ("file_key") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "private_file_deletion" cascade;`);
  }
}
