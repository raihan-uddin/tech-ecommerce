import * as migration_20261216_070545_initial from "./20261216_070545_initial.ts";
import * as migration_20261217_160000_post_featured_seo_image from "./20261217_160000_post_featured_seo_image.ts";
import * as migration_20261219_073030_pages from "./20261219_073030_pages.ts";
import * as migration_20261219_074921_menus from "./20261219_074921_menus.ts";
import * as migration_20261219_082408_menu_link_warnings from "./20261219_082408_menu_link_warnings.ts";
import * as migration_20261223_204110_scheduled_publish from "./20261223_204110_scheduled_publish.ts";
import * as migration_20261223_210133_bangla_status from "./20261223_210133_bangla_status.ts";
import * as migration_20261223_211125_user_disabled from "./20261223_211125_user_disabled.ts";
import * as migration_20261224_175850_media_storage_fields from "./20261224_175850_media_storage_fields.ts";
import * as migration_20261224_192028_old_image_files_job from "./20261224_192028_old_image_files_job.ts";

export const migrations = [
  {
    up: migration_20261216_070545_initial.up,
    down: migration_20261216_070545_initial.down,
    name: "20261216_070545_initial",
  },
  {
    up: migration_20261217_160000_post_featured_seo_image.up,
    down: migration_20261217_160000_post_featured_seo_image.down,
    name: "20261217_160000_post_featured_seo_image",
  },
  {
    up: migration_20261219_073030_pages.up,
    down: migration_20261219_073030_pages.down,
    name: "20261219_073030_pages",
  },
  {
    up: migration_20261219_074921_menus.up,
    down: migration_20261219_074921_menus.down,
    name: "20261219_074921_menus",
  },
  {
    up: migration_20261219_082408_menu_link_warnings.up,
    down: migration_20261219_082408_menu_link_warnings.down,
    name: "20261219_082408_menu_link_warnings",
  },
  {
    up: migration_20261223_204110_scheduled_publish.up,
    down: migration_20261223_204110_scheduled_publish.down,
    name: "20261223_204110_scheduled_publish",
  },
  {
    up: migration_20261223_210133_bangla_status.up,
    down: migration_20261223_210133_bangla_status.down,
    name: "20261223_210133_bangla_status",
  },
  {
    up: migration_20261223_211125_user_disabled.up,
    down: migration_20261223_211125_user_disabled.down,
    name: "20261223_211125_user_disabled",
  },
  {
    up: migration_20261224_175850_media_storage_fields.up,
    down: migration_20261224_175850_media_storage_fields.down,
    name: "20261224_175850_media_storage_fields",
  },
  {
    up: migration_20261224_192028_old_image_files_job.up,
    down: migration_20261224_192028_old_image_files_job.down,
    name: "20261224_192028_old_image_files_job",
  },
];
