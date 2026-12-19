import { type MigrateDownArgs, type MigrateUpArgs, sql } from "@payloadcms/db-postgres";

// #533 review L2: a draft menu lists links that would 404 instead of refusing the save.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "menus" ADD COLUMN "link_warnings" varchar;
  ALTER TABLE "_menus_v" ADD COLUMN "version_link_warnings" varchar;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "menus" DROP COLUMN "link_warnings";
  ALTER TABLE "_menus_v" DROP COLUMN "version_link_warnings";`);
}
