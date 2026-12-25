import { type MigrateDownArgs, type MigrateUpArgs, sql } from "@payloadcms/db-postgres";

// Issue 580: the stored "Bangla: translated / not translated" flag on articles and pages
// (payload/bangla-status.ts), for the list column and filter. The backfill applies the same rule
// to what is already there, in the documents and in every saved version: a Bangla title, and
// Bangla text (an article's body with at least one word; a page's body or one of its blocks).

const hasText = (column: string) => `coalesce(${column}, '') ~ '[^[:space:]]'`;
/** A rich-text document (Lexical JSON) with at least one non-empty text node. */
const hasWords = (column: string) =>
  `coalesce(jsonb_path_exists(${column}, '$.**.text ? (@ like_regex "[^[:space:]]")'), false)`;

/** One UPDATE per table. Exported for the CMS smoke test, which runs them on real rows. */
export const BACKFILL = [
  `UPDATE "posts" d SET "bangla" = CASE WHEN EXISTS (
     SELECT 1 FROM "posts_locales" l WHERE l."_parent_id" = d."id" AND l."_locale" = 'bn'
       AND ${hasText('l."title"')} AND ${hasWords('l."body"')}
   ) THEN 'translated' ELSE 'missing' END::"enum_posts_bangla"`,
  `UPDATE "_posts_v" d SET "version_bangla" = CASE WHEN EXISTS (
     SELECT 1 FROM "_posts_v_locales" l WHERE l."_parent_id" = d."id" AND l."_locale" = 'bn'
       AND ${hasText('l."version_title"')} AND ${hasWords('l."version_body"')}
   ) THEN 'translated' ELSE 'missing' END::"enum__posts_v_version_bangla"`,
  `UPDATE "pages" d SET "bangla" = CASE WHEN EXISTS (
     SELECT 1 FROM "pages_locales" l WHERE l."_parent_id" = d."id" AND l."_locale" = 'bn'
       AND ${hasText('l."title"')} AND (${hasText('l."body"')}
         OR EXISTS (SELECT 1 FROM "pages_blocks_section" b WHERE b."_parent_id" = d."id" AND b."_locale" = 'bn')
         OR EXISTS (SELECT 1 FROM "pages_blocks_in_short" b WHERE b."_parent_id" = d."id" AND b."_locale" = 'bn'))
   ) THEN 'translated' ELSE 'missing' END::"enum_pages_bangla"`,
  `UPDATE "_pages_v" d SET "version_bangla" = CASE WHEN EXISTS (
     SELECT 1 FROM "_pages_v_locales" l WHERE l."_parent_id" = d."id" AND l."_locale" = 'bn'
       AND ${hasText('l."version_title"')} AND (${hasText('l."version_body"')}
         OR EXISTS (SELECT 1 FROM "_pages_v_blocks_section" b WHERE b."_parent_id" = d."id" AND b."_locale" = 'bn')
         OR EXISTS (SELECT 1 FROM "_pages_v_blocks_in_short" b WHERE b."_parent_id" = d."id" AND b."_locale" = 'bn'))
   ) THEN 'translated' ELSE 'missing' END::"enum__pages_v_version_bangla"`,
];

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_pages_bangla" AS ENUM('translated', 'missing');
  CREATE TYPE "public"."enum__pages_v_version_bangla" AS ENUM('translated', 'missing');
  CREATE TYPE "public"."enum_posts_bangla" AS ENUM('translated', 'missing');
  CREATE TYPE "public"."enum__posts_v_version_bangla" AS ENUM('translated', 'missing');
  ALTER TABLE "pages" ADD COLUMN "bangla" "enum_pages_bangla" DEFAULT 'missing';
  ALTER TABLE "_pages_v" ADD COLUMN "version_bangla" "enum__pages_v_version_bangla" DEFAULT 'missing';
  ALTER TABLE "posts" ADD COLUMN "bangla" "enum_posts_bangla" DEFAULT 'missing';
  ALTER TABLE "_posts_v" ADD COLUMN "version_bangla" "enum__posts_v_version_bangla" DEFAULT 'missing';
  CREATE INDEX "pages_bangla_idx" ON "pages" USING btree ("bangla");
  CREATE INDEX "_pages_v_version_version_bangla_idx" ON "_pages_v" USING btree ("version_bangla");
  CREATE INDEX "posts_bangla_idx" ON "posts" USING btree ("bangla");
  CREATE INDEX "_posts_v_version_version_bangla_idx" ON "_posts_v" USING btree ("version_bangla");`);
  for (const statement of BACKFILL) await db.execute(sql.raw(statement));
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "pages_bangla_idx";
  DROP INDEX "_pages_v_version_version_bangla_idx";
  DROP INDEX "posts_bangla_idx";
  DROP INDEX "_posts_v_version_version_bangla_idx";
  ALTER TABLE "pages" DROP COLUMN "bangla";
  ALTER TABLE "_pages_v" DROP COLUMN "version_bangla";
  ALTER TABLE "posts" DROP COLUMN "bangla";
  ALTER TABLE "_posts_v" DROP COLUMN "version_bangla";
  DROP TYPE "public"."enum_pages_bangla";
  DROP TYPE "public"."enum__pages_v_version_bangla";
  DROP TYPE "public"."enum_posts_bangla";
  DROP TYPE "public"."enum__posts_v_version_bangla";`)
}
