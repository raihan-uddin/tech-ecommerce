import { type MigrateDownArgs, type MigrateUpArgs, sql } from "@payloadcms/db-postgres";

// #533: mega menu and footer columns. Link targets are checked in the global hook, not here.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_menus_mega_items_columns_links_link_type" AS ENUM('category', 'brand', 'page', 'path');
  CREATE TYPE "public"."enum_menus_mega_items_link_type" AS ENUM('category', 'brand', 'page', 'path');
  CREATE TYPE "public"."enum_menus_footer_columns_links_link_type" AS ENUM('category', 'brand', 'page', 'path');
  CREATE TYPE "public"."enum_menus_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__menus_v_version_mega_items_columns_links_link_type" AS ENUM('category', 'brand', 'page', 'path');
  CREATE TYPE "public"."enum__menus_v_version_mega_items_link_type" AS ENUM('category', 'brand', 'page', 'path');
  CREATE TYPE "public"."enum__menus_v_version_footer_columns_links_link_type" AS ENUM('category', 'brand', 'page', 'path');
  CREATE TYPE "public"."enum__menus_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__menus_v_published_locale" AS ENUM('en', 'bn');
  CREATE TABLE "menus_mega_items_columns_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"link_type" "enum_menus_mega_items_columns_links_link_type",
  	"link_value" varchar
  );
  
  CREATE TABLE "menus_mega_items_columns_links_locales" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "menus_mega_items_columns" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "menus_mega_items_columns_locales" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "menus_mega_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"link_type" "enum_menus_mega_items_link_type",
  	"link_value" varchar
  );
  
  CREATE TABLE "menus_mega_items_locales" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "menus_footer_columns_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"link_type" "enum_menus_footer_columns_links_link_type",
  	"link_value" varchar
  );
  
  CREATE TABLE "menus_footer_columns_links_locales" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "menus_footer_columns" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "menus_footer_columns_locales" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "menus" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"_status" "enum_menus_status" DEFAULT 'draft',
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "_menus_v_version_mega_items_columns_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"link_type" "enum__menus_v_version_mega_items_columns_links_link_type",
  	"link_value" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_menus_v_version_mega_items_columns_links_locales" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_menus_v_version_mega_items_columns" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_menus_v_version_mega_items_columns_locales" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_menus_v_version_mega_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"link_type" "enum__menus_v_version_mega_items_link_type",
  	"link_value" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_menus_v_version_mega_items_locales" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_menus_v_version_footer_columns_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"link_type" "enum__menus_v_version_footer_columns_links_link_type",
  	"link_value" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_menus_v_version_footer_columns_links_locales" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_menus_v_version_footer_columns" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_menus_v_version_footer_columns_locales" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_menus_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"version__status" "enum__menus_v_version_status" DEFAULT 'draft',
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "enum__menus_v_published_locale",
  	"latest" boolean,
  	"autosave" boolean
  );
  
  ALTER TABLE "menus_mega_items_columns_links" ADD CONSTRAINT "menus_mega_items_columns_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_mega_items_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_mega_items_columns_links_locales" ADD CONSTRAINT "menus_mega_items_columns_links_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_mega_items_columns_links"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_mega_items_columns" ADD CONSTRAINT "menus_mega_items_columns_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_mega_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_mega_items_columns_locales" ADD CONSTRAINT "menus_mega_items_columns_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_mega_items_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_mega_items" ADD CONSTRAINT "menus_mega_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_mega_items_locales" ADD CONSTRAINT "menus_mega_items_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_mega_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_footer_columns_links" ADD CONSTRAINT "menus_footer_columns_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_footer_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_footer_columns_links_locales" ADD CONSTRAINT "menus_footer_columns_links_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_footer_columns_links"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_footer_columns" ADD CONSTRAINT "menus_footer_columns_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "menus_footer_columns_locales" ADD CONSTRAINT "menus_footer_columns_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."menus_footer_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_mega_items_columns_links" ADD CONSTRAINT "_menus_v_version_mega_items_columns_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_mega_items_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_mega_items_columns_links_locales" ADD CONSTRAINT "_menus_v_version_mega_items_columns_links_locales_parent__fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_mega_items_columns_links"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_mega_items_columns" ADD CONSTRAINT "_menus_v_version_mega_items_columns_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_mega_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_mega_items_columns_locales" ADD CONSTRAINT "_menus_v_version_mega_items_columns_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_mega_items_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_mega_items" ADD CONSTRAINT "_menus_v_version_mega_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_mega_items_locales" ADD CONSTRAINT "_menus_v_version_mega_items_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_mega_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_footer_columns_links" ADD CONSTRAINT "_menus_v_version_footer_columns_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_footer_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_footer_columns_links_locales" ADD CONSTRAINT "_menus_v_version_footer_columns_links_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_footer_columns_links"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_footer_columns" ADD CONSTRAINT "_menus_v_version_footer_columns_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_menus_v_version_footer_columns_locales" ADD CONSTRAINT "_menus_v_version_footer_columns_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_menus_v_version_footer_columns"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "menus_mega_items_columns_links_order_idx" ON "menus_mega_items_columns_links" USING btree ("_order");
  CREATE INDEX "menus_mega_items_columns_links_parent_id_idx" ON "menus_mega_items_columns_links" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "menus_mega_items_columns_links_locales_locale_parent_id_uniq" ON "menus_mega_items_columns_links_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "menus_mega_items_columns_links_locales_parent_id_idx" ON "menus_mega_items_columns_links_locales" USING btree ("_parent_id");
  CREATE INDEX "menus_mega_items_columns_order_idx" ON "menus_mega_items_columns" USING btree ("_order");
  CREATE INDEX "menus_mega_items_columns_parent_id_idx" ON "menus_mega_items_columns" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "menus_mega_items_columns_locales_locale_parent_id_unique" ON "menus_mega_items_columns_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "menus_mega_items_columns_locales_parent_id_idx" ON "menus_mega_items_columns_locales" USING btree ("_parent_id");
  CREATE INDEX "menus_mega_items_order_idx" ON "menus_mega_items" USING btree ("_order");
  CREATE INDEX "menus_mega_items_parent_id_idx" ON "menus_mega_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "menus_mega_items_locales_locale_parent_id_unique" ON "menus_mega_items_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "menus_mega_items_locales_parent_id_idx" ON "menus_mega_items_locales" USING btree ("_parent_id");
  CREATE INDEX "menus_footer_columns_links_order_idx" ON "menus_footer_columns_links" USING btree ("_order");
  CREATE INDEX "menus_footer_columns_links_parent_id_idx" ON "menus_footer_columns_links" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "menus_footer_columns_links_locales_locale_parent_id_unique" ON "menus_footer_columns_links_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "menus_footer_columns_links_locales_parent_id_idx" ON "menus_footer_columns_links_locales" USING btree ("_parent_id");
  CREATE INDEX "menus_footer_columns_order_idx" ON "menus_footer_columns" USING btree ("_order");
  CREATE INDEX "menus_footer_columns_parent_id_idx" ON "menus_footer_columns" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "menus_footer_columns_locales_locale_parent_id_unique" ON "menus_footer_columns_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "menus_footer_columns_locales_parent_id_idx" ON "menus_footer_columns_locales" USING btree ("_parent_id");
  CREATE INDEX "menus__status_idx" ON "menus" USING btree ("_status");
  CREATE INDEX "_menus_v_version_mega_items_columns_links_order_idx" ON "_menus_v_version_mega_items_columns_links" USING btree ("_order");
  CREATE INDEX "_menus_v_version_mega_items_columns_links_parent_id_idx" ON "_menus_v_version_mega_items_columns_links" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_menus_v_version_mega_items_columns_links_locales_locale_par" ON "_menus_v_version_mega_items_columns_links_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_menus_v_version_mega_items_columns_links_locales_parent_idx" ON "_menus_v_version_mega_items_columns_links_locales" USING btree ("_parent_id");
  CREATE INDEX "_menus_v_version_mega_items_columns_order_idx" ON "_menus_v_version_mega_items_columns" USING btree ("_order");
  CREATE INDEX "_menus_v_version_mega_items_columns_parent_id_idx" ON "_menus_v_version_mega_items_columns" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_menus_v_version_mega_items_columns_locales_locale_parent_id" ON "_menus_v_version_mega_items_columns_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_menus_v_version_mega_items_columns_locales_parent_id_idx" ON "_menus_v_version_mega_items_columns_locales" USING btree ("_parent_id");
  CREATE INDEX "_menus_v_version_mega_items_order_idx" ON "_menus_v_version_mega_items" USING btree ("_order");
  CREATE INDEX "_menus_v_version_mega_items_parent_id_idx" ON "_menus_v_version_mega_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_menus_v_version_mega_items_locales_locale_parent_id_unique" ON "_menus_v_version_mega_items_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_menus_v_version_mega_items_locales_parent_id_idx" ON "_menus_v_version_mega_items_locales" USING btree ("_parent_id");
  CREATE INDEX "_menus_v_version_footer_columns_links_order_idx" ON "_menus_v_version_footer_columns_links" USING btree ("_order");
  CREATE INDEX "_menus_v_version_footer_columns_links_parent_id_idx" ON "_menus_v_version_footer_columns_links" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_menus_v_version_footer_columns_links_locales_locale_parent_" ON "_menus_v_version_footer_columns_links_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_menus_v_version_footer_columns_links_locales_parent_id_idx" ON "_menus_v_version_footer_columns_links_locales" USING btree ("_parent_id");
  CREATE INDEX "_menus_v_version_footer_columns_order_idx" ON "_menus_v_version_footer_columns" USING btree ("_order");
  CREATE INDEX "_menus_v_version_footer_columns_parent_id_idx" ON "_menus_v_version_footer_columns" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_menus_v_version_footer_columns_locales_locale_parent_id_uni" ON "_menus_v_version_footer_columns_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_menus_v_version_footer_columns_locales_parent_id_idx" ON "_menus_v_version_footer_columns_locales" USING btree ("_parent_id");
  CREATE INDEX "_menus_v_version_version__status_idx" ON "_menus_v" USING btree ("version__status");
  CREATE INDEX "_menus_v_created_at_idx" ON "_menus_v" USING btree ("created_at");
  CREATE INDEX "_menus_v_updated_at_idx" ON "_menus_v" USING btree ("updated_at");
  CREATE INDEX "_menus_v_snapshot_idx" ON "_menus_v" USING btree ("snapshot");
  CREATE INDEX "_menus_v_published_locale_idx" ON "_menus_v" USING btree ("published_locale");
  CREATE INDEX "_menus_v_latest_idx" ON "_menus_v" USING btree ("latest");
  CREATE INDEX "_menus_v_autosave_idx" ON "_menus_v" USING btree ("autosave");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "menus_mega_items_columns_links" CASCADE;
  DROP TABLE "menus_mega_items_columns_links_locales" CASCADE;
  DROP TABLE "menus_mega_items_columns" CASCADE;
  DROP TABLE "menus_mega_items_columns_locales" CASCADE;
  DROP TABLE "menus_mega_items" CASCADE;
  DROP TABLE "menus_mega_items_locales" CASCADE;
  DROP TABLE "menus_footer_columns_links" CASCADE;
  DROP TABLE "menus_footer_columns_links_locales" CASCADE;
  DROP TABLE "menus_footer_columns" CASCADE;
  DROP TABLE "menus_footer_columns_locales" CASCADE;
  DROP TABLE "menus" CASCADE;
  DROP TABLE "_menus_v_version_mega_items_columns_links" CASCADE;
  DROP TABLE "_menus_v_version_mega_items_columns_links_locales" CASCADE;
  DROP TABLE "_menus_v_version_mega_items_columns" CASCADE;
  DROP TABLE "_menus_v_version_mega_items_columns_locales" CASCADE;
  DROP TABLE "_menus_v_version_mega_items" CASCADE;
  DROP TABLE "_menus_v_version_mega_items_locales" CASCADE;
  DROP TABLE "_menus_v_version_footer_columns_links" CASCADE;
  DROP TABLE "_menus_v_version_footer_columns_links_locales" CASCADE;
  DROP TABLE "_menus_v_version_footer_columns" CASCADE;
  DROP TABLE "_menus_v_version_footer_columns_locales" CASCADE;
  DROP TABLE "_menus_v" CASCADE;
  DROP TYPE "public"."enum_menus_mega_items_columns_links_link_type";
  DROP TYPE "public"."enum_menus_mega_items_link_type";
  DROP TYPE "public"."enum_menus_footer_columns_links_link_type";
  DROP TYPE "public"."enum_menus_status";
  DROP TYPE "public"."enum__menus_v_version_mega_items_columns_links_link_type";
  DROP TYPE "public"."enum__menus_v_version_mega_items_link_type";
  DROP TYPE "public"."enum__menus_v_version_footer_columns_links_link_type";
  DROP TYPE "public"."enum__menus_v_version_status";
  DROP TYPE "public"."enum__menus_v_published_locale";`)
}
