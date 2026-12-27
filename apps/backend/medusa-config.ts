import path from "node:path";
import { defineConfig, loadEnv, Modules } from "@medusajs/framework/utils";

// One .env at the repo root serves every app (see /.env.example).
loadEnv(process.env.NODE_ENV || "development", path.resolve(__dirname, "../.."));

const redisUrl = process.env.REDIS_URL;

// Boot secrets come from the server env file. Fail closed: the fallback exists only for
// NODE_ENV development or test; any other (or unset) NODE_ENV without the secret stops boot.
function secret(name: "JWT_SECRET" | "COOKIE_SECRET"): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") {
    return "local-dev-only";
  }
  throw new Error(`${name} is not set (NODE_ENV=${process.env.NODE_ENV ?? "unset"})`);
}

// Media on Cloudflare R2 (#22): public bucket for media, separate private bucket for exports
// (R2 has no per-object ACLs). Without S3_BUCKET (local dev, tests) Medusa's local file
// provider is used. Each bucket has its own token, scoped to that bucket only.
const r2Endpoint = { endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION || "auto" };
const fileModules = process.env.S3_BUCKET
  ? [
      {
        key: Modules.FILE,
        resolve: "@medusajs/medusa/file",
        options: {
          providers: [
            {
              resolve: "./src/modules/file-r2",
              id: "r2",
              options: {
                public: {
                  ...r2Endpoint,
                  bucket: process.env.S3_BUCKET,
                  access_key_id: process.env.S3_ACCESS_KEY_ID,
                  secret_access_key: process.env.S3_SECRET_ACCESS_KEY,
                  file_url: process.env.S3_FILE_URL,
                },
                private: {
                  ...r2Endpoint,
                  bucket: process.env.S3_PRIVATE_BUCKET,
                  access_key_id: process.env.S3_PRIVATE_ACCESS_KEY_ID,
                  secret_access_key: process.env.S3_PRIVATE_SECRET_ACCESS_KEY,
                },
                private_url_seconds: Number(process.env.S3_PRIVATE_URL_SECONDS || 300),
              },
            },
          ],
        },
      },
    ]
  : [];

// Customer sign-in with Google (#920): on only when both keys are set. Google sends the shopper
// back to the storefront's callback page, which finishes the sign-in server side.
const googleAuth =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        resolve: "./src/modules/auth-google",
        id: "google",
        options: {
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          callbackUrl: `${(process.env.STOREFRONT_URL || "http://localhost:3000").replace(/\/$/, "")}/account/google/callback`,
        },
      }
    : null;

// Failed queue jobs kept in Redis: 7 days, the newest 500 per queue at most.
const FAILED_JOBS_KEPT = { age: 7 * 24 * 60 * 60, count: 500 };

// Redis-backed infrastructure modules (ADR 0002 §2). Without REDIS_URL (integration
// tests) Medusa falls back to its in-memory event bus, workflow engine and locking.
const redisModules = redisUrl
  ? [
      {
        // Medusa's Redis event bus with our failure report on top (src/modules/event-bus-redis).
        key: Modules.EVENT_BUS,
        resolve: "./src/modules/event-bus-redis",
        options: {
          redisUrl,
          // Subscribers (issue 25): an event whose subscriber throws is tried 5 times in all,
          // 5, 10, 20 and 40 seconds apart (75 s: a database or worker restart), and only the
          // subscribers that failed run again. After the last attempt it is reported once.
          // Redis stays small: a finished event is removed at once; a failed one is kept for
          // diagnosis for 7 days, the newest 500 at most (a payload is a few ids).
          jobOptions: {
            attempts: 5,
            backoff: { type: "exponential", delay: 5000 },
            removeOnComplete: true,
            removeOnFail: FAILED_JOBS_KEPT,
          },
        },
      },
      {
        resolve: "@medusajs/medusa/workflow-engine-redis",
        options: {
          redis: {
            redisUrl,
            // Medusa sets its own limits on scheduled-job runs (finished: 1 day or 1,000; failed:
            // 7 days or 5,000) and removes finished retry and timeout jobs at once. This bounds
            // what is left: failed jobs of the workflow queues.
            queueOptions: { defaultJobOptions: { removeOnFail: FAILED_JOBS_KEPT } },
          },
        },
      },
      {
        // Two-step sign-in (open challenges, wrong-code counts) and Google's one-time `state`: all
        // of it short-lived (at most 20 minutes, set per entry by core's Auth Module). Its own key
        // prefix, so nothing here touches the queues, locks, sessions or rate limits in the same
        // Redis. Queries are not cached (that is Medusa's "caching" flag, off).
        key: Modules.CACHING,
        resolve: "@medusajs/medusa/caching",
        options: {
          providers: [
            {
              resolve: "@medusajs/medusa/caching-redis",
              id: "caching-redis",
              is_default: true,
              // `ttl` in seconds: only for an entry stored without its own.
              options: { redisUrl, prefix: "medusa-cache:", ttl: 900 },
            },
          ],
        },
      },
      {
        key: Modules.LOCKING,
        resolve: "@medusajs/medusa/locking",
        options: {
          providers: [
            {
              // Medusa's Redis locks with an answer for shoppers when Redis is lost (issue 1797).
              resolve: "./src/modules/locking-redis",
              id: "locking-redis",
              is_default: true,
              options: { redisUrl },
            },
          ],
        },
      },
    ]
  : [];

export default defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl,
    // server = HTTP + admin, worker = subscribers/jobs, shared = both (local dev).
    workerMode: (process.env.MEDUSA_WORKER_MODE as "shared" | "worker" | "server") || "shared",
    http: {
      storeCors: process.env.STORE_CORS || "http://localhost:3000",
      adminCors: process.env.ADMIN_CORS || "http://localhost:9000",
      authCors: process.env.AUTH_CORS || "http://localhost:3000,http://localhost:9000",
      // Customers log in with phone + password (#213); emailpass stays for email-only accounts.
      // Staff use emailpass only.
      // Customers sign in only with phonepass (phone or email, rate-limited, #213); the
      // storefront never uses customer emailpass, so its unlimited login is switched off.
      authMethodsPerActor: {
        user: ["emailpass"],
        customer: googleAuth ? ["phonepass", "google"] : ["phonepass"],
      },
      jwtSecret: secret("JWT_SECRET"),
      cookieSecret: secret("COOKIE_SECRET"),
    },
  },
  admin: {
    // The worker process never serves the admin.
    disable:
      process.env.DISABLE_MEDUSA_ADMIN === "true" || process.env.MEDUSA_WORKER_MODE === "worker",
  },
  modules: [
    ...redisModules,
    ...fileModules,
    // Catalogue modules (data-model.md §2.1–2.3)
    { resolve: "./src/modules/brand" },
    // Reusable public media library (issue 808)
    { resolve: "./src/modules/media" },
    // 301 redirects for old URLs (technical-seo-spec §2)
    { resolve: "./src/modules/redirect" },
    // Staff-only data checks on products (not metadata: that is public in the Store API)
    { resolve: "./src/modules/product-check" },
    // The 404 log with redirect suggestions (issue 517)
    { resolve: "./src/modules/not-found-log" },
    // Parcel events staff enter: a branch, a delivery attempt, a note (issue 483)
    { resolve: "./src/modules/shipping" },
    // Indexable filter landing pages, kept in admin (technical-seo-spec §5)
    { resolve: "./src/modules/filter-page" },
    // "X vs Y" comparison pages (issue 194)
    { resolve: "./src/modules/comparison" },
    { resolve: "./src/modules/attribute" },
    { resolve: "./src/modules/pricing-extras" },
    // Notify me and product requests (data-model.md §2.6)
    { resolve: "./src/modules/demand" },
    // Expected restock records behind the "Expected ~date" stock state (issue 319)
    { resolve: "./src/modules/expected-restock" },
    // Reorder points per variant and location (issue 316)
    { resolve: "./src/modules/reorder-point" },
    { resolve: "./src/modules/return-notice" },
    // Product reviews and questions (issue 903)
    { resolve: "./src/modules/reviews" },
    // Customers' saved products (issue 196)
    { resolve: "./src/modules/wishlist" },
    // Pending customer email changes: hashed single-use links (issue 789)
    { resolve: "./src/modules/email-change" },
    // Customers' saved builder packages and their quotations (issues 607, 225)
    { resolve: "./src/modules/builder-account" },
    // The Package Builder's anonymous daily counter (issue 569)
    { resolve: "./src/modules/builder-metrics" },
    // Staff roles and permissions (data-model.md §2.9); our own, not Medusa Enterprise RBAC.
    { resolve: "./src/modules/staff-rbac" },
    // The role each staff invite grants, given on acceptance (#286).
    { resolve: "./src/modules/staff-invite" },
    // Append-only audit log (data-model.md §2.10); our own, not Medusa Enterprise audit.
    { resolve: "./src/modules/audit-log" },
    // Encrypted integration keys (#432)
    { resolve: "./src/modules/integrations" },
    // Business details and store rules (data-model.md §2.8).
    { resolve: "./src/modules/shop-settings" },
    {
      // Core auth with its default emailpass and MFA options, plus our phonepass (#213).
      key: Modules.AUTH,
      resolve: "@medusajs/medusa/auth",
      options: {
        // A sign-in's two-factor challenge lives 5 minutes and is void after 5 wrong codes (core's
        // defaults, pinned: the admin may run without Cloudflare Access, review of #1474 M1).
        mfa: {
          encryption_key: process.env.AUTH_MFA_ENCRYPTION_KEY,
          challenge_ttl_seconds: 300,
          challenge_max_attempts: 5,
          // Removing one's own setup asks for a code: a session left open is not enough (issue 289).
          disable_policy: "challenge",
        },
        providers: [
          { resolve: "@medusajs/medusa/auth-emailpass", id: "emailpass" },
          { resolve: "./src/modules/auth-phonepass", id: "phonepass" },
          ...(googleAuth ? [googleAuth] : []),
        ],
      },
    },
    {
      // Order emails (#487): Brevo free tier; the key comes from the integrations store.
      resolve: "@medusajs/medusa/notification",
      options: {
        providers: [
          {
            resolve: "./src/modules/notification-brevo",
            id: "brevo",
            options: { channels: ["email"] },
          },
          // The bell in the admin (`feed` channel, issue 1628): core's import and export workflows
          // end with a notice there. Medusa registers this provider only while the module is not
          // configured by hand; it stores the notice and sends nothing, so it needs no key.
          {
            resolve: "@medusajs/medusa/notification-local",
            id: "local",
            options: { channels: ["feed"] },
          },
        ],
      },
    },
    {
      // COD = Medusa's built-in pp_system_default; pay at showroom = pp_showroom_default (#625).
      // Online gateways (#491): pp_sslcommerz_default, pp_bkash_default, pp_nagad_default. Registered always,
      // switched off until the client saves keys and turns one on in admin (Integrations).
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          { resolve: "./src/modules/payment-showroom", id: "default" },
          { resolve: "./src/modules/payment-sslcommerz", id: "default" },
          { resolve: "./src/modules/payment-bkash", id: "default" },
          { resolve: "./src/modules/payment-nagad", id: "default" },
        ],
      },
    },
  ],
});
