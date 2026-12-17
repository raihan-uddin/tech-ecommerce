import * as migration_20261216_070545_initial from "./20261216_070545_initial.ts";
import * as migration_20261217_160000_post_featured_seo_image from "./20261217_160000_post_featured_seo_image.ts";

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
];
