import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// #516: a featured flag for the /guides hero, and a share image per language.
// The old share image is copied onto both locales before the single column is dropped.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "posts" ADD COLUMN "featured" boolean DEFAULT false;
  ALTER TABLE "_posts_v" ADD COLUMN "version_featured" boolean DEFAULT false;

  ALTER TABLE "posts_locales" ADD COLUMN "seo_image_id" integer;
  ALTER TABLE "_posts_v_locales" ADD COLUMN "version_seo_image_id" integer;

  UPDATE "posts_locales" AS l
  SET "seo_image_id" = p."seo_image_id"
  FROM "posts" AS p
  WHERE l."_parent_id" = p."id" AND p."seo_image_id" IS NOT NULL;

  UPDATE "_posts_v_locales" AS l
  SET "version_seo_image_id" = v."version_seo_image_id"
  FROM "_posts_v" AS v
  WHERE l."_parent_id" = v."id" AND v."version_seo_image_id" IS NOT NULL;

  ALTER TABLE "posts" DROP CONSTRAINT "posts_seo_image_id_media_id_fk";
  DROP INDEX "posts_seo_seo_image_idx";
  ALTER TABLE "posts" DROP COLUMN "seo_image_id";

  ALTER TABLE "_posts_v" DROP CONSTRAINT "_posts_v_version_seo_image_id_media_id_fk";
  DROP INDEX "_posts_v_version_seo_version_seo_image_idx";
  ALTER TABLE "_posts_v" DROP COLUMN "version_seo_image_id";

  ALTER TABLE "posts_locales" ADD CONSTRAINT "posts_locales_seo_image_id_media_id_fk" FOREIGN KEY ("seo_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "posts_locales_seo_image_idx" ON "posts_locales" USING btree ("seo_image_id");

  ALTER TABLE "_posts_v_locales" ADD CONSTRAINT "_posts_v_locales_version_seo_image_id_media_id_fk" FOREIGN KEY ("version_seo_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "_posts_v_locales_version_seo_image_idx" ON "_posts_v_locales" USING btree ("version_seo_image_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "posts" ADD COLUMN "seo_image_id" integer;
  ALTER TABLE "_posts_v" ADD COLUMN "version_seo_image_id" integer;

  UPDATE "posts" AS p
  SET "seo_image_id" = l."seo_image_id"
  FROM "posts_locales" AS l
  WHERE l."_parent_id" = p."id" AND l."_locale" = 'en' AND l."seo_image_id" IS NOT NULL;

  UPDATE "_posts_v" AS v
  SET "version_seo_image_id" = l."version_seo_image_id"
  FROM "_posts_v_locales" AS l
  WHERE l."_parent_id" = v."id" AND l."_locale" = 'en' AND l."version_seo_image_id" IS NOT NULL;

  ALTER TABLE "posts" ADD CONSTRAINT "posts_seo_image_id_media_id_fk" FOREIGN KEY ("seo_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "posts_seo_seo_image_idx" ON "posts" USING btree ("seo_image_id");
  ALTER TABLE "_posts_v" ADD CONSTRAINT "_posts_v_version_seo_image_id_media_id_fk" FOREIGN KEY ("version_seo_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "_posts_v_version_seo_version_seo_image_idx" ON "_posts_v" USING btree ("version_seo_image_id");

  ALTER TABLE "posts_locales" DROP CONSTRAINT "posts_locales_seo_image_id_media_id_fk";
  DROP INDEX "posts_locales_seo_image_idx";
  ALTER TABLE "posts_locales" DROP COLUMN "seo_image_id";
  ALTER TABLE "_posts_v_locales" DROP CONSTRAINT "_posts_v_locales_version_seo_image_id_media_id_fk";
  DROP INDEX "_posts_v_locales_version_seo_image_idx";
  ALTER TABLE "_posts_v_locales" DROP COLUMN "version_seo_image_id";

  ALTER TABLE "posts" DROP COLUMN "featured";
  ALTER TABLE "_posts_v" DROP COLUMN "version_featured";
  `)
}
