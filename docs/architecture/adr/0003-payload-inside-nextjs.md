# ADR 0003: Payload CMS 3 inside the storefront Next.js app

- **Status:** Proposed (3 Dec 2026), for owner review. **Updated the same day for the 10 Dec launch: separate Payload users at launch, single sign-on after.** Details HANDOFF decision 10 ("Payload runs inside the storefront Next.js app"), which this ADR does not reopen.
- **Issues:** #574 (epic D-12), #577 install, #580 localisation and workflow, #583 media on R2, #586 revalidation, #589 admin theme, #292 same roles in Payload, #328/#329 home hero, #513 content, #125 admin protection

## Context

Content (pages, blog, guides, authors, FAQ, home hero, menus) is edited in Payload, in English and বাংলা, with draft → preview → schedule → publish and versions (admin-panel-spec §5.7, #580). Payload runs inside `apps/storefront` (decided). Open points this ADR settles:

1. Which Payload version, database layout and migration flow.
2. How localisation, access control, drafts and media work.
3. The build and memory cost on the single VPS.
4. **Staff identity.** #577 says "Users collection for editors (separate from Medusa staff)". #292 says "one identity and one role for Medusa admin and Payload, no separate Payload passwords". The two issues conflict.

Facts from current docs (Sources at the end):

- **Payload 3.94.2** (24 Nov 2026) is the latest 3.x release; Payload **4.0 is in beta** (4.0.0-beta.12). Payload 3.94 supports **Next.js ≥ 16.4.5 and < 17** (or 15.2–15.4), and Node `^22.23.5 || ^24.22.3 || >=26.13.1`. Compatibility with Next.js `cacheComponents` is **not guaranteed**.
- `@payloadcms/db-postgres` has a `schemaName` option, but it is marked **experimental**. Dev uses Drizzle `push`; production uses `payload migrate:create` / `payload migrate` (or `prodMigrations` at start-up). Do not mix push and migrations on one database.
- Localisation is field-level (`localized: true`), with `fallback` configurable globally and per locale. Per-locale publish status (`localizeStatus`) is **experimental**.
- Access control: collection, global and field functions. The Local API **skips access control by default** (`overrideAccess: true`).
- Auth: custom `strategies` on an auth collection, and `disableLocalStrategy: true` removes email/password login. There is no documented example of trusting an external system's JWT, but the strategy API allows it (inference). No built-in 2FA.
- Versions (100 per doc by default), drafts, autosave, scheduled publish (needs the Jobs Queue running), live preview.
- `@payloadcms/storage-s3` works with R2 (`endpoint`, `forcePathStyle: true`); images are processed by `sharp`.
- Admin UI translations include **Bangla (`bnBd`)**.
- There is no official build-memory or RAM figure.

## Options

### Database layout

| Option                                                        | Verdict                                                                                                                             |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Same DB as Medusa, `public` schema                            | Rejected: table-name clashes, and the two apps' migrations would mix.                                                               |
| Same DB, separate `schemaName`                                | Rejected for now: the option is experimental.                                                                                       |
| **Separate database `payload` on the same PostgreSQL server** | **Chosen**: clean isolation, separate DB user, separate backups, no experimental flag. #4 already plans DBs `medusa` and `payload`. |

### Staff identity (#577 vs #292)

| Option                                                                                    | For                                                                                                              | Against                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A. Separate Payload users with Payload passwords (#577)                                   | Works out of the box                                                                                             | Two passwords, two offboardings, roles defined twice. Breaks #292 and the "single role matrix" rule (#281). Needs its own 2FA.          |
| **B. Medusa is the only identity; Payload trusts a short-lived token from Medusa (#292)** | One login, one role, one offboarding. Uses `packages/permissions`. Payload's local password login is turned off. | Custom code (a token route in Medusa, a strategy in Payload). The pattern is inferred from the strategy API, so it needs a short spike. |
| C. An external IdP (OIDC) for both                                                        | Standard                                                                                                         | Medusa's OIDC package is now under its Enterprise licence (ADR 0002). Another service to run. Too much for two apps on one VPS.         |

## Decision

1. **Pin Payload 3.x** (3.94.x at scaffold time, exact version in the lockfile). Do not start on the 4.0 beta. Plan the move to Payload 4 after launch, when it is stable and supports our Next.js version. The Next.js version for the storefront is **capped by Payload's supported range** (today 16.4.5 – <17). Renovate PRs that bump Next.js must pass Payload's peer range.
2. **Database:** its own database `payload`, its own DB user, on the installation's PostgreSQL. Dev uses `push`. Committed migrations (`apps/storefront/src/payload/migrations`) run as a **deploy step** (`payload migrate` in a one-off container) before the new storefront container starts. Builds in CI need no database.
3. **Routes and exposure:** Payload admin at `/cms` and its REST API at `/cms-api` (custom `routes`), so they do not clash with our `/api/*` route handlers. Caddy serves them **only** on `cms.<domain>`, which sits behind Cloudflare Access like `admin.<domain>` (#125). The public storefront host returns 404 for `/cms*`. GraphQL is turned off (not needed).
4. **Reading content:** the storefront reads Payload through the **Local API** (`getPayload`) in server components, always with `overrideAccess: false` and `draft: false` for public pages, wrapped in `unstable_cache` with tags (ADR 0006). Draft preview uses Payload live preview with a signed preview token.
5. **Localisation:** `locales: ['en', 'bn']`, `defaultLocale: 'en'`, **`fallback: false`** (#580: no English body text on `/bn`). A `/bn` page whose Bangla body is empty is shown with the "not yet translated" state and is left out of the `/bn` sitemap (#539). One publish status for both locales (we do not use the experimental `localizeStatus`). Admin UI languages: English and `bnBd`.
6. **Workflow:** `versions: { drafts: { autosave: true, schedulePublish: true }, maxPerDoc: 50 }` on content collections. The Payload Jobs Queue runs inside the storefront process (`autoRun`, every minute), which is enough for scheduled publish on one instance.
7. **Access control:** each collection's `access` functions read the staff user's permission keys from `packages/permissions`: `content.view` read drafts, `content.edit` create/update, `content.publish` publish. Hero slides follow the same keys (#328). The theme stays in Medusa (#353).
8. **Media:** `@payloadcms/storage-s3` on the client's R2 bucket under the `cms/` prefix, public URLs via `generateFileURL` → `https://media.<domain>/cms/...`. Image sizes are generated with sharp at upload (thumbnail, card, hero desktop, hero mobile), plus `next/image` at delivery (ADR 0006).
9. **Revalidation:** `afterChange` / `afterDelete` hooks call `revalidateTag` for the doc's tag and its listings (EN + `/bn`), purge the URL at Cloudflare, and emit an IndexNow/sitemap event (#586). They are guarded by `context.disableRevalidate` for bulk imports.
10. **Staff identity, in two stages (lead decision, 3 Dec 2026, for the 10 Dec launch):**
    - **Launch: Option A.** Payload has its own `users` auth collection (email + password) for the few content editors. It sits behind Cloudflare Access on `cms.<domain>`, which is the second factor. Each user carries a role key from the same matrix (`content_seo`, `writer`, `owner`, `manager`), and the access functions read the `content.*` keys for that role from `packages/permissions/default-matrix.json`, so roles are defined once. Offboarding = disable in Medusa **and** in Payload (one checklist line, #127).
    - **After launch: Option B** (single identity from Medusa), once the spike below passes. The design is kept here.

```mermaid
sequenceDiagram
    autonumber
    actor S as Staff
    participant MA as Medusa admin (admin.<domain>)
    participant MB as Medusa backend
    participant P as Payload in storefront (cms.<domain>)
    S->>MA: signs in (email + password, 2FA step)
    S->>MA: clicks "Content (CMS)"
    MA->>MB: POST /admin/cms/sso-token (admin session)
    MB->>MB: check user active + content.view, audit "cms.sso"
    MB-->>MA: JWT {sub, role, perms, aud: payload, exp: 60 s} signed with CMS_SSO_SECRET
    MA->>P: redirect /cms/sso?token=…
    P->>P: verify signature, aud, exp, jti not reused
    P->>P: upsert staff_users {medusa_user_id, name, role, perms}
    P-->>S: Payload session cookie (8 h), then /cms
    Note over P: Every request: the custom strategy loads the staff user, rejects it if disabled
    MB-->>P: on user.disabled / role change: worker calls POST /api/cms/staff-sync (HMAC) to disable or refresh
```

- `staff_users` is a Payload auth collection with `disableLocalStrategy: true` and one custom strategy. It holds no passwords.
- 2FA, lockout and offboarding happen once, in Medusa (#288–#290). Cloudflare Access in front of `cms.<domain>` adds a second gate.
- Payload writes its changes to the Medusa audit log by calling `POST /admin/audit/ingest` from an `afterChange` hook, with a service token (#292, #294). `source: payload`.
- **Spike (after launch):** prove the strategy plus session cookie with Payload 3.94. If it fails, fall back to Option A for launch, with Payload users mirroring the same role keys, and record that in #292.
- #577 (separate Payload users) matches the launch stage. #292 (same identity) becomes the post-launch stage.

**As built (16 Dec 2026, #1303, plan `docs/sprints/cms-payload-plan.md`; owner decision and security review of #1308 the same day):**

- **Payload 3.97.0** (since 24 Dec; peer range Next.js `>=16.4.5 <17`, React `^19.3.1`; we run 16.5.3 / 19.3.1). Still not 4.0 (beta).
- **Routes and host (supersedes decision 3):** admin at **`/cms`**, REST at **`/cms/api/<collection>`**, served on **`admin.<domain>/cms`** next to Medusa's admin (`/app`, `/admin/*`), behind the same Access application and origin JWT check. No `cms.<domain>` host. The shop host answers 404 for `/cms*`; `deploy.sh` smoke-tests both. GraphQL is not mounted.
- **Own container (amends "one Node process" below):** the storefront image also runs as `storefront-cms` (compose profile `cms`, `PAYLOAD_ADMIN=on`), the only process that serves the admin, REST API and server functions, with its own memory limit (1 GB), on its own compose network with only Caddy and Postgres, and answering nothing but `/cms*` (and its healthcheck). The shop container never serves the CMS and has no Payload settings, so a server action forwarded inside Next from a shop page cannot reach Payload. Caddy sets Medusa's security headers on Medusa's paths only; the CMS keeps its own strict CSP.
- **Fail closed:** off unless `PAYLOAD_ENABLED=on` (+ `PAYLOAD_ADMIN=on` for the admin), a secret of 32+ characters that is not a placeholder, a database URL, `PAYLOAD_SERVER_URL=https://admin.<domain>` (also the only CSRF origin), and the request's host is that host. Payload's colour-scheme client hints are set on `/cms` only.
- **Migrations (decision 2):** committed, applied by `prodMigrations` when Payload first initialises in `storefront-cms` (no CLI in the standalone image); `deploy.sh` already backs up `payload` first. No dev push.
- **Roles (decision 10):** the role select offers the matrix roles with `content.view` except the off-by-default developer. The first account must be `PAYLOAD_OWNER_EMAIL` and becomes the owner; the last owner cannot be removed or demoted; only the owner unlocks; passwords 12+. Without `content.publish` every update or restore must be a draft save, and authors and images cannot be changed.
- **Media (decision 8):** a separate R2 bucket and token for CMS images (`PAYLOAD_S3_*`), not the product bucket under `cms/`; images made smaller to 2560 px and stored as WebP at upload (EXIF dropped), max 52 megapixels (AVIF 13) and 30 MB (issue 2028).

## Consequences

- One Node process serves both the storefront and the CMS. A heavy CMS action (bulk upload) uses the storefront's memory. That is acceptable at our size; the storefront container gets 1.5 GB (ADR 0006).
- Payload adds a large set of modules, so build time and memory grow. Builds run in CI, never on the VPS (ADR 0006 §7). No official RAM figure exists: **unverified**, measured in S0 by the performance engineer.
- The storefront's Next.js upgrades wait for Payload support. Cache Components waits too (ADR 0006).
- Two databases to back up (both in the nightly `pg_dump`, #27).
- Medusa admin and Payload admin look different. #589 themes Payload's admin with the client tokens. The B · Modern admin later embeds or links Payload screens (ADR 0005).

## Left out on purpose

- A separate `apps/cms` deployment.
- Payload GraphQL.
- Payload 4 beta.
- Per-locale publish status.
- Payload 2FA: Cloudflare Access provides the second factor at launch.
- Payload as the product catalogue: products stay in Medusa only.

## Sources (checked 3 Dec 2026)

| Claim                                                                                                         | Source                                                                                                                                   | Version / date                                    |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Latest 3.x and 4.0 beta                                                                                       | https://github.com/payloadcms/payload/releases, https://www.npmjs.com/package/payload                                                    | 3.94.2 (24 Nov 2026), 4.0.0-beta.12 (24 Nov 2026) |
| Supported Next.js and Node versions; `cacheComponents` not guaranteed; `withPayload`, `(payload)` route group | https://payloadcms.com/docs/v3/getting-started/installation.md                                                                           | 3.94.2                                            |
| Postgres adapter, experimental `schemaName`                                                                   | https://payloadcms.com/docs/v3/database/postgres.md                                                                                      | v3 docs                                           |
| Migrations: push vs migrate, `prodMigrations`                                                                 | https://payloadcms.com/docs/v3/database/migrations.md                                                                                    | v3 docs                                           |
| Localisation, fallback, experimental `localizeStatus`                                                         | https://payloadcms.com/docs/v3/configuration/localization.md                                                                             | v3 docs                                           |
| Field access control                                                                                          | https://payloadcms.com/docs/v3/access-control/fields.md                                                                                  | v3 docs                                           |
| Custom strategies, `disableLocalStrategy`                                                                     | https://payloadcms.com/docs/v3/authentication/custom-strategies.md, https://payloadcms.com/docs/v3/authentication/overview.md            | v3 docs                                           |
| Versions, drafts, scheduled publish (needs jobs), autosave, live preview                                      | https://payloadcms.com/docs/v3/versions/overview.md, …/versions/drafts.md, …/versions/autosave.md, …/live-preview/overview.md            | v3 docs                                           |
| S3 adapter with R2 (`forcePathStyle`)                                                                         | https://payloadcms.com/docs/v3/upload/storage-adapters.md                                                                                | v3 docs                                           |
| Local API, `overrideAccess` default true                                                                      | https://payloadcms.com/docs/v3/local-api/overview.md                                                                                     | v3 docs                                           |
| Revalidation hook pattern                                                                                     | https://github.com/payloadcms/payload/blob/3.x/templates/website/src/collections/Pages/hooks/revalidatePage.ts                           | 3.x branch                                        |
| Bangla admin translations (`bnBd`)                                                                            | https://github.com/payloadcms/payload/tree/3.x/packages/translations/src/languages, https://payloadcms.com/docs/v3/configuration/i18n.md | 3.x                                               |

**Unverified:** Payload trusting an external JWT through a custom strategy (inferred from the API, so spike it first); build and runtime memory figures; built-in 2FA (none found).
