import { Migration } from "@medusajs/framework/mikro-orm/migrations";
import { BACKFILL_QUOTATION_SHARE_CODE_SQL } from "../backfill-share-code";

// Cleanup of shared package links (issue 1589). Additive: two nullable columns and one index.
// - `shared_package.last_viewed_at`: when the link was last opened (null = not since it was
//   made, so the job counts from `created_at`). Rows that already exist start at the time this
//   migration runs, not at their creation, so no existing link can be deleted sooner than a full
//   period after the deploy.
// - `quotation.share_code`: the shared link a quotation's PDF opens, so the job can keep it.
//   Existing quotations get theirs by the data step (backfill-share-code.ts).
// Down removes the index and both columns.
export class Migration20261224100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "shared_package" add column if not exists "last_viewed_at" timestamptz null;`,
    );
    this.addSql(
      `update "shared_package" set "last_viewed_at" = now() where "last_viewed_at" is null;`,
    );
    this.addSql(
      `alter table if exists "quotation" add column if not exists "share_code" text null;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_quotation_share_code" ON "quotation" ("share_code") WHERE deleted_at IS NULL;`,
    );
    this.addSql(BACKFILL_QUOTATION_SHARE_CODE_SQL);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_quotation_share_code";`);
    this.addSql(`alter table if exists "quotation" drop column if exists "share_code";`);
    this.addSql(`alter table if exists "shared_package" drop column if exists "last_viewed_at";`);
  }
}
