# apps/storefront

Next.js 16 (App Router, Cache Components off: ADR 0003/0006) + Tailwind v4 + `@technova/tokens`. Payload CMS 3 runs inside this app, off unless `PAYLOAD_ENABLED=on` (see "CMS (Payload)" below, plan in `docs/sprints/cms-payload-plan.md`). Pages are built from Figma 283:1159 (desktop) and 283:1160 / 47:19611 (mobile).

## Run

```bash
cp apps/storefront/.env.example apps/storefront/.env.local   # set MEDUSA_PUBLISHABLE_KEY
CLIENT=tmebd pnpm dev        # or: pnpm --filter @technova/storefront dev
CLIENT=arvex pnpm build
```

`next start` also reads `next.config.ts`, so `CLIENT` must be set at runtime too (the client's image sets it).

Without a reachable Medusa the home page shows a "temporarily unavailable" note and renders per request (it is not cached in that state).

## Layout

| Path                     | What                                                                                                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/site.ts`        | Public client config, inlined at build from `clients/<CLIENT>/client.json` (no contact details: those come from admin settings)                                                        |
| `src/lib/data/*`         | The only place that talks to Medusa (JS SDK, BD/BDT region, cache tags `product:`, `category:`, `listing`, `settings`). 404 → `null` → `notFound()`; outage → `MedusaUnavailableError` |
| `src/app/api/revalidate` | `POST` with `x-revalidate-timestamp` + `x-revalidate-signature: sha256=HMAC(REVALIDATE_SECRET, "<ts>.<body>")`, body `{"tags": [...]}`; returns the product URLs to purge              |
| `src/i18n/*`             | next-intl: English at `/`, Bangla at `/bn`, locale from the path only; `getAlternates()` / `pageAlternates()` for canonical + hreflang                                                 |
| `messages/{en,bn}.json`  | UI strings. Keys are typed (`pnpm typecheck` fails on unknown keys); `test/messages.test.ts` fails on missing/extra/empty keys                                                         |
| `@technova/ui/format`    | `formatPrice` (৳1,25,000, Latin digits on both locales), `formatDate`                                                                                                                  |

Theme: `<html data-theme>` = `client.json` `theme.preset`; the locale layouts inline the CSS of the one palette in use (`lib/theme.ts`, issue 359), so no stylesheet has palette colours; the root not-found page inlines the default one, and the last-resort global-error page links `/palette.css` (a route that serves the default palette). Fonts come from `@technova/tokens/fonts.css` (Inter; Hind Siliguri for বাংলা and ৳).

## CMS (Payload)

Payload 3 (issue 1303, ADR 0003): admin at `/cms`, REST at `/cms/api/<collection>`. In production it is served at `https://admin.<domain>/cms` by its own container (`storefront-cms` in `infra/compose.prod.yaml`, the same image with `PAYLOAD_ADMIN=on`), behind Cloudflare Access; the shop host answers 404 for `/cms*`. The shop reads published info pages and a published menu when `PAYLOAD_ENABLED=on`. The shop container leaves that off, so live pages stay on Markdown and the menu stays generated.

It fails closed (`src/payload/enabled.ts`): unless `PAYLOAD_ENABLED=on`, `PAYLOAD_ADMIN=on`, a secret of 32+ characters, a database URL and (in production) `PAYLOAD_SERVER_URL=https://admin.<domain>` are all set, and the request came to that host (localhost in development), `/cms` and `/cms/api` answer 404 and nothing connects to the database.

| Path                           | What                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/payload.config.ts`        | Config: routes, Postgres, locales `en` + `bn` (no fallback), admin UI EN/বাংলা, CSRF, own R2 bucket                                                                                                                                                                                                                                                                                                                                           |
| `src/payload/enabled.ts`       | The switches and the per-request gate (host, forwarded server actions)                                                                                                                                                                                                                                                                                                                                                                        |
| `src/payload/collections/*`    | Pages, Posts, Authors, Media, Users. Image alt text is required in English; Bangla is optional and the shop falls back to the English alt (issue 583)                                                                                                                                                                                                                                                                                         |
| `src/payload/globals/menus.ts` | Mega menu and footer columns. Publishing is refused when a link would 404; a draft save keeps the link and lists it under "Link warnings" (migration `20261219_082408_menu_link_warnings`). Category and brand lists are read page by page to the end. The shop uses a published menu; otherwise it keeps the generated one. The CMS container cannot reach Medusa, so a category or brand link is refused there until the catalogue answers. |
| `src/payload/indexnow.ts`      | IndexNow after a publish of an article or a page (issue 586): the page in English, and `/bn` when Bangla is written. Same rules as the backend (`INDEXNOW_KEY`, `SITE_URL` on a production domain); drafts, unpublished and untranslated pages are not sent; a failure is logged and never fails the save                                                                                                                                     |
| `src/payload/access.ts`        | Access from `packages/permissions` (role → `content.view` / `edit` / `publish`, `staff.manage`)                                                                                                                                                                                                                                                                                                                                               |
| `src/payload/migrations/`      | Committed migrations; `storefront-cms` applies them when Payload first starts (`prodMigrations`)                                                                                                                                                                                                                                                                                                                                              |
| `src/app/(payload)/`           | Payload's admin (`cms/[[...segments]]`) and REST (`cms/api/[...slug]`) routes, each gated                                                                                                                                                                                                                                                                                                                                                     |
| `src/payload/admin-theme.ts`   | The admin's look per client (issue 589): the default palette's Payload CSS from `packages/tokens` (`dist/payload-admin/`), Inter + Hind Siliguri, the client's logo (login), icon-only logo D (nav), favicon and "· <name> CMS" title, built into `TN_CMS_ADMIN` by `next.config.ts`. Images are data: URLs because the admin host serves only `/cms` and `/_next`. Graphics: `src/payload/admin/graphics.tsx`                                |
| `src/payload-types.ts`         | Generated types (`pnpm --filter @technova/storefront cms:types` also rewrites the import map). The CI "CMS smoke" job runs it and fails when the committed files differ (issue 577)                                                                                                                                                                                                                                                           |

Local setup (a throwaway Postgres, or the `payload` database of the root `compose.yaml`):

```bash
docker run -d --name payload-dev -e POSTGRES_USER=payload -e POSTGRES_PASSWORD=payload \
  -e POSTGRES_DB=payload -p 127.0.0.1:9532:5432 postgres:17.12-alpine
# apps/storefront/.env.local
PAYLOAD_ENABLED=on
PAYLOAD_ADMIN=on
PAYLOAD_DATABASE_URL=postgres://payload:payload@127.0.0.1:9532/payload
PAYLOAD_SECRET=<openssl rand -hex 32>
PAYLOAD_OWNER_EMAIL=you@example.com   # the only address that can create the first account

cd apps/storefront
pnpm payload migrate        # creates the tables
CLIENT=tmebd pnpm dev       # then open http://localhost:3000/cms and register with PAYLOAD_OWNER_EMAIL
```

Changing a collection: edit it, then `pnpm payload migrate:create <name>` and commit the migration. Node runs these files with its own type stripping, so change the generated `import { MigrateUpArgs, MigrateDownArgs, sql }` to `import { type MigrateDownArgs, type MigrateUpArgs, sql }` and add `.ts` to the import in `migrations/index.ts`. Then `pnpm cms:types`. Dev never uses schema "push".

Smoke test of the Local API (first owner, roles, draft article in EN and বাংলা, publish and live-edit rules, owner protection, image limits) against an **empty** database: `PAYLOAD_SMOKE_DATABASE_URL=postgres://payload:payload@127.0.0.1:9532/payload pnpm vitest run test/cms-local-api.test.ts`. Without the variable it is skipped (CI).

**Scheduled publish (issue 580).** Articles and pages have "Schedule publish" next to Publish (Payload's `versions.drafts.schedulePublish`): pick a date and time, in Bangladesh time (`admin.timezones`, Asia/Dhaka only), to publish or unpublish. Only someone who may publish can schedule, and the job publishes in that person's name, so it does nothing if they can no longer publish when it runs. A scheduled event is a row in Payload's job queue (`payload_jobs`). There is no worker process: the `storefront-cms` container checks the queue once a minute (`jobs.autoRun`), from start-up (`src/instrumentation-node.ts`), so a publish happens within a minute of its time, or within a minute of the container coming back if it was down. The shop container never runs jobs, and the REST endpoint `/cms/api/payload-jobs/run` is closed to everyone. Publishing by a job runs the same hooks as the Publish button, so the shop refreshes the same way: at once with `STOREFRONT_INTERNAL_URL` and `REVALIDATE_SECRET`, otherwise within its 10-minute ISR. IndexNow is told at the same moment. Saving a draft or scheduling it tells nobody, and until its time only the staff preview shows it. The job publishes the newest saved version at that time, including drafts saved after it was scheduled. If two CMS processes run, each job is claimed by one of them. To unschedule, delete the event in the "Schedule publish" drawer.

**Draft preview (issue 580).** Articles and pages have a Preview button (Payload's `admin.preview`) that shows the newest saved version on the shop, to that staff member only. The button opens `/cms/api/<collection>/<id>/preview-link` on the admin host, which checks the signed-in account (`content.view`, and that it can read the document) and redirects to the shop's `/api/cms-preview?token=…` with a link token: signed with a key derived from `PAYLOAD_SECRET` for this purpose only, valid 60 seconds, naming one document. The shop switches on Next.js draft mode, sets a 30-minute session token for that same document in an HttpOnly, SameSite=Lax cookie (`tn_cms_preview`) and redirects to `/cms-preview/<collection>/<id>` (`/bn/…` for Bangla), which draws the draft with the public page's own components under a "Preview" bar with an exit link (`/api/cms-preview/exit`). Rules (`src/lib/cms/preview-core.ts`, ADR 0006): the preview page needs draft mode and a valid session token for that very document, otherwise it is a 404; it is rendered per request and every response to a browser in a preview, and every answer on the preview paths, is sent `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow` by the proxy; the public pages (`/guides/…`, `/privacy`, …) never read a draft, so a visitor gets the published version or a 404 as before. It needs the shop to read the CMS (`PAYLOAD_ENABLED=on` with the same `PAYLOAD_SECRET` and database as the CMS container); with the CMS off the start route is a 404. Caddy lists `/api/cms-preview` and `/api/cms-preview/exit` in `@public_api`.

**Not translated flag (issue 580).** Articles and pages have a read-only "Bangla" field with the values Translated and Not translated (`src/payload/bangla-status.ts`), shown as a column in the lists and usable in the list's Filters ("Bangla is equal to Not translated"). It is worked out on every save and stored: translated means a Bangla title and Bangla text (an article's body with at least one word; a page's body or at least one block). Bangla is never filled from English, so a "Not translated" document shows "not translated yet" (articles) or no page (info pages) on `/bn`. The list shows the newest saved version, so the flag follows a draft before it is published. Migration `20261223_210133_bangla_status` adds the column and backfills existing documents and versions with the same rule.
