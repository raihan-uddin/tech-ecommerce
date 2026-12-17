import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261217063000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "media_item" ("id" text not null, "file_key" text null, "url" text not null, "thumbnail_url" text null, "filename" text not null, "mime_type" text not null, "kind" text not null default 'image', "source" text not null default 'upload', "size_bytes" integer null, "alt" jsonb null, "tags" jsonb null, "uploaded_by" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "media_item_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_media_item_url_unique" ON "media_item" ("url") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_media_item_kind" ON "media_item" ("kind") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_media_item_deleted_at" ON "media_item" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "media_item" cascade;`);
  }
}
