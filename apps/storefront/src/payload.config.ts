import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { S3ClientConfig } from "@aws-sdk/client-s3";
import { type PostgresAdapter, postgresAdapter } from "@payloadcms/db-postgres";
import { LinkFeature, lexicalEditor } from "@payloadcms/richtext-lexical";
import { s3Storage } from "@payloadcms/storage-s3";
import { bnBd } from "@payloadcms/translations/languages/bnBd";
import { en } from "@payloadcms/translations/languages/en";
import { buildConfig } from "payload";
import sharp from "sharp";
import { cmsAdminTheme } from "./payload/admin-theme.ts";
import { Authors } from "./payload/collections/authors.ts";
import { Media } from "./payload/collections/media.ts";
import { Pages } from "./payload/collections/pages.ts";
import { Posts } from "./payload/collections/posts.ts";
import { shopReadsCms } from "./payload/enabled.ts";
import { Users } from "./payload/collections/users.ts";
import { editorBangla } from "./payload/editor-bangla.ts";
import { IMAGE_QUEUE, imageFiles, releaseImageJobs } from "./payload/image-files.ts";
import { Menus } from "./payload/globals/menus.ts";
import { migrations } from "./payload/migrations/index.ts";
import { releaseStuckJobs } from "./payload/scheduled-jobs.ts";
import { seedMissingPages } from "./payload/seed-pages.ts";
import { fileTooLarge, MAX_UPLOAD_MB } from "./payload/upload-limit.ts";

// Payload CMS inside the storefront (ADR 0003, issue 1303). Off unless PAYLOAD_ENABLED=on
// (payload/enabled.ts). Admin at /cms and REST at /cms/api/<collection> (owner, 16 Dec 2026):
// Caddy serves both on admin.<domain> next to Medusa's admin (/app, /admin/*), behind Cloudflare
// Access, and answers 404 for /cms* on the shop host.
// Builds need no database: nothing connects until the first admin or API request.

const dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const adminTheme = cmsAdminTheme();
// The shop's container (issue 586): it only reads, with its own role and without the CMS's secret,
// so it never migrates, seeds or runs jobs. Its secret signs nothing.
const readOnly = shopReadsCms(env);

// In the CMS container (the only one that takes uploads): one image at a time and no
// decoded-image cache. The shop container's next/image keeps sharp's defaults.
if (env.PAYLOAD_ADMIN === "on") {
  sharp.concurrency(1);
  sharp.cache(false);
}

/**
 * R2 for uploads: the CMS's OWN bucket and token (PAYLOAD_S3_*), never the product media bucket.
 * R2 tokens are per bucket, so a CMS token cannot touch product photos. Public URLs from
 * PAYLOAD_S3_FILE_URL (e.g. https://cms-media.<domain>). Not set = local files (development).
 * The shop's container knows that public address only: enough for the images' URLs, and no client
 * is made before an upload.
 */
const r2 = Boolean(
  (readOnly && env.PAYLOAD_S3_FILE_URL) ||
  (env.PAYLOAD_S3_BUCKET &&
    env.PAYLOAD_S3_ENDPOINT &&
    env.PAYLOAD_S3_ACCESS_KEY_ID &&
    env.PAYLOAD_S3_SECRET_ACCESS_KEY),
);
const s3: S3ClientConfig = {
  endpoint: env.PAYLOAD_S3_ENDPOINT,
  region: "auto",
  forcePathStyle: true,
  // A store that does not answer must not hold a save or a delete, with its open transaction and
  // database connection, for ever. The client has no limits of its own. These are per attempt,
  // and it makes three: a silent store holds a delete for about 47 s.
  requestHandler: {
    connectionTimeout: 3_000,
    requestTimeout: 15_000,
    throwOnRequestTimeout: true,
  },
  credentials: {
    accessKeyId: env.PAYLOAD_S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: env.PAYLOAD_S3_SECRET_ACCESS_KEY ?? "",
  },
};
const storage = s3Storage({
  enabled: r2,
  // The same tables with R2 on or off, so one set of migrations fits every installation.
  alwaysInsertFields: true,
  bucket: env.PAYLOAD_S3_BUCKET ?? "",
  collections: {
    media: {
      generateFileURL: ({ filename, prefix }) =>
        `${env.PAYLOAD_S3_FILE_URL ?? ""}/${prefix ? `${prefix}/` : ""}${filename}`,
    },
  },
  config: s3,
});
const images = imageFiles(env.PAYLOAD_S3_BUCKET ?? "", s3);

export default buildConfig({
  // https://admin.<domain> in production (payload/enabled.ts refuses anything else): absolute
  // admin links, and the only origin whose cookie-authenticated requests Payload accepts.
  serverURL: env.PAYLOAD_SERVER_URL ?? "",
  csrf: env.PAYLOAD_SERVER_URL ? [env.PAYLOAD_SERVER_URL] : [],
  routes: { admin: "/cms", api: "/cms/api" },
  // Session cookie "cms-token": host-only on admin.<domain>, apart from Medusa's admin session
  // (connect.sid). Payload always sets Path=/; the name keeps the two apart.
  cookiePrefix: "cms",
  secret: readOnly ? randomBytes(32).toString("hex") : (env.PAYLOAD_SECRET ?? ""),
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: dirname,
      importMapFile: path.resolve(dirname, "app/(payload)/cms/importMap.ts"),
    },
    // The client's name, favicon, logo and icon (issue 589; payload/admin-theme.ts). TN_CMS_ADMIN
    // is set by the build; Payload's CLI runs without it (the components stay in the import map).
    meta: {
      titleSuffix: adminTheme ? `· ${adminTheme.name} CMS` : "· CMS",
      robots: "noindex, nofollow",
      ...(adminTheme && {
        icons: [{ rel: "icon", type: "image/svg+xml", url: adminTheme.favicon }],
      }),
    },
    components: {
      graphics: {
        Logo: "./payload/admin/graphics.tsx#Logo",
        Icon: "./payload/admin/graphics.tsx#Icon",
      },
    },
    // Not Gravatar: it would send a hash of every staff email to a third party (and CSP blocks it).
    avatar: "default",
    // Scheduled publish (issue 580): the time an editor picks is Bangladesh time.
    timezones: {
      defaultTimezone: "Asia/Dhaka",
      supportedTimezones: [{ label: "Dhaka (GMT+6)", value: "Asia/Dhaka" }],
    },
  },
  // GraphQL is not used (ADR 0003): its routes are not mounted.
  graphQL: { disable: true },
  collections: [Pages, Posts, Authors, Media, Users],
  globals: [Menus],
  // Scheduled publish (issue 580) is a queued job. There is no worker process: the CMS container
  // (a server that is always running) checks the queue once a minute, from start-up
  // (instrumentation-node.ts). The shop container never runs jobs, and the REST run endpoint
  // (/cms/api/payload-jobs/run) is closed to everyone.
  jobs: {
    access: { run: () => false },
    tasks: [images.task],
    // Before each check: jobs cut off by a restart go back in the queue.
    shouldAutoRun: async (payload) => {
      await Promise.all([releaseStuckJobs(payload), releaseImageJobs(payload)]).catch(
        (err: unknown) =>
          payload.logger.error({ err, msg: "CMS schedule: stuck jobs not checked" }),
      );
      // Not waited for: the queue goes on.
      if (r2) void images.dailyCheck(payload);
      return true;
    },
    autoRun:
      env.PAYLOAD_ADMIN === "on"
        ? ["default", IMAGE_QUEUE].map((queue) => ({ cron: "* * * * *", queue }))
        : [],
  },
  // A new installation gets one draft per info page, from this client's Markdown (issue 530).
  // A slug that is already there is not written again. A failure here must not take the admin down.
  onInit: async (payload) => {
    if (readOnly) {
      // Without a listener, a restart of Postgres would end the shop's process.
      const { pool } = payload.db as unknown as PostgresAdapter;
      pool.on("error", (err) =>
        payload.logger.warn(`CMS database connection lost: ${err.message}`),
      );
      return;
    }
    if (process.env.PAYLOAD_SEED_PAGES === "off") return;
    try {
      await seedMissingPages(payload);
    } catch (err) {
      payload.logger.error({ err, msg: "CMS page seed skipped" });
    }
  },
  editor: lexicalEditor({
    features: ({ defaultFeatures }) => [
      // No links to staff accounts: internal links point at articles and authors only.
      ...defaultFeatures.filter((f) => f.key !== "relationship" && f.key !== "link"),
      LinkFeature({ enabledCollections: ["posts", "authors"] }),
    ],
  }),
  // EN + বাংলা content; an empty Bangla field stays empty (no English on /bn, #580).
  localization: {
    locales: [
      { code: "en", label: "English" },
      { code: "bn", label: "বাংলা" },
    ],
    defaultLocale: "en",
    fallback: false,
  },
  i18n: {
    supportedLanguages: { en, "bn-BD": bnBd },
    fallbackLanguage: "en",
    translations: { "bn-BD": { lexical: editorBangla } },
  },
  db: postgresAdapter({
    pool: {
      connectionString: (readOnly ? env.CMS_SHOP_DATABASE_URL : env.PAYLOAD_DATABASE_URL) ?? "",
      // The shop's role may have 8 connections: two containers during a deploy.
      max: readOnly ? 3 : 5,
      // A shop page never hangs on the CMS's database.
      ...(readOnly && { connectionTimeoutMillis: 5000 }),
    },
    disableCreateDatabase: readOnly,
    // One way to change the schema everywhere: committed migrations (no dev push), so a local
    // database never drifts from what production runs. Production applies them on start.
    push: false,
    migrationDir: path.resolve(dirname, "payload/migrations"),
    ...(!readOnly && { prodMigrations: migrations }),
  }),
  sharp,
  // proxy.ts refuses most of these before, in the editor's language (payload/upload-limit.ts).
  upload: {
    limits: { fileSize: MAX_UPLOAD_MB * 1e6 },
    responseOnLimit: `${fileTooLarge.en} ${fileTooLarge["bn-BD"]}`,
  },
  plugins: [r2 ? images.strict(storage) : storage],
  typescript: { outputFile: path.resolve(dirname, "payload-types.ts") },
  telemetry: false,
});
