import { type MigrateDownArgs, type MigrateUpArgs, sql } from "@payloadcms/db-postgres";

// The storage plugin's own fields on images: payload.config.ts always adds them
// (alwaysInsertFields), so the tables are the same with R2 on or off. Both stay unused today:
// `prefix` is '' (no folder) and `_objectkey` is empty.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "media" ADD COLUMN "prefix" varchar DEFAULT '';
  ALTER TABLE "media" ADD COLUMN "_objectkey" varchar;`);
}

// `_objectkey` is filled only by direct browser uploads (`clientUploads`, off). If those are ever
// switched on, going down loses the way to the files uploaded like that.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "media" DROP COLUMN "prefix";
  ALTER TABLE "media" DROP COLUMN "_objectkey";`);
}
