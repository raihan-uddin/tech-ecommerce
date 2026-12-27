# ADR 0004: One installation per client, configured from `clients/<id>/`

- **Status:** Proposed (3 Dec 2026), for owner review. Restates and details HANDOFF decisions 2.1, 2.2, 2.3 and 9.
- **Issues:** #2, #7, #8, #119–#128 (access and isolation), #283 (role presets), #353–#356 (theme, flags, presets), #367 (business settings), #108 (Arvex rollout)

## Context

HANDOFF fixes two things: every client is a **separate installation** (own database, domain, admin, payment and courier accounts) and **one template** serves all clients, with differences only in theme, presets and flags. What is not yet written down is _where_ each kind of per-client difference lives, and what is fixed at build or install time versus editable in the admin at runtime.

## Options

| Option                                                                             | Summary                                                                                                                    | Verdict                                                                                   |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| A. Multi-tenant (one install, many stores)                                         | One DB with a tenant id                                                                                                    | Rejected by the owner (HANDOFF §2, decisions 1 and 9). Listed only for completeness.      |
| **B. One install per client, config in git + admin settings in each install's DB** | `clients/<id>/` holds defaults and assets; each install seeds its DB from them; staff change runtime settings in the admin | **Chosen**                                                                                |
| C. One install per client, everything in env vars                                  | No files                                                                                                                   | Theme presets, logos and role presets do not fit env vars; no validation; hard to review. |

## Decision

### 1. What an installation is

One installation = one client × one environment (staging or production). Each has its own:

- host (production; VPS or free ARM host, decided later) or an isolated Compose project (staging, see `environments.md`)
- PostgreSQL databases and DB users (`medusa`, `payload`), Redis, Meilisearch index and keys
- R2 buckets (`<client>-media`, `<client>-backups`) and bucket-scoped tokens
- Cloudflare zone, API tokens, Access policy
- Medusa admin users, Payload content (no SSO across clients, #128)
- payment, courier, SMS and email accounts (credentials in that install's DB, encrypted, ADR 0002 / `modules-and-apis.md`)
- GitHub environment and deploy key

Only the **code** and the **container images** are shared.

### 2. Three layers of per-client difference

| Layer                    | Where                                         | Changed by                | When it applies                 | Examples                                                                                                                                                                          |
| ------------------------ | --------------------------------------------- | ------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Client definition** | `clients/<id>/` in git                        | us, by PR                 | build and install (seed)        | id, locales, currency, domains, default theme preset, default flags, role preset, logos, synonyms, seed business details                                                          |
| **2. Secrets and infra** | encrypted secret store → env at deploy (#124) | us (DevOps)               | process start                   | DB URLs, JWT/cookie secrets, R2 keys, Cloudflare token, `INTEGRATIONS_ENC_KEY`                                                                                                    |
| **3. Runtime settings**  | that install's database                       | client staff in the admin | immediately (with revalidation) | business & contact details (#367), Theme & Layout published version (#354), feature flags (#355), installation bands (#337), payment/courier config (#432), roles (custom copies) |

Precedence: **runtime setting (layer 3) > client definition (layer 1) > code default**. Layer 1 is the seed for layer 3: on first install the seed copies business details, theme preset, flags and roles into the DB. Re-running the seed never overwrites a value staff have changed (it only adds new keys and updates default roles, as #282 says).

### 3. `clients/<id>/` contents

```
clients/<id>/
  client.json          validated by zod in packages/config (#7); build fails if invalid
  theme/preset.json    default Theme & Layout config (#356): palette mode id, fonts, layouts, hero, header, login, card style
  logos/               logo slots (header light/dark, square, footer, og) from Figma exports (#8); small SVG/PNG web assets only
  roles.json           optional overrides to the default role matrix (#283), e.g. Manager refund limit
  seed/                business details (#367), installation bands (#337) if the client installs, store/region/location, demo data for staging
  search/synonyms.json Meilisearch synonyms incl. Bangla terms (#161)
```

`client.json` holds what is fixed for the life of the installation (id, locales, currency, domains) plus **seed defaults** for everything in layer 3. Business details, flags and theme are seeded from it, then owned by the admin. This keeps #7 ("client.json holds everything that differs") and #367 ("nothing hard-coded; the admin is the single source") both true: the file is the starting value, the admin setting is the live value.

### 4. Build and image strategy

- **Backend image:** one image for all clients per release. Client behaviour comes from env + DB. `CLIENT_ID` is only used by the seed.
- **Storefront image:** built **per client** per release (`storefront:<version>-<client>`), because Next.js inlines `NEXT_PUBLIC_*` values and the client's static assets at build time. Pages are not pre-rendered at build (`generateStaticParams` returns an empty list or a small set), so the build does not need a running backend; pages render on first request and are then cached (ADR 0006).
- CI builds both clients on every PR (#12). "Update all clients" = deploy the same release tag to each installation, one by one, staging first (#16).

### 5. Client-specific behaviour is a flag, never a branch

Example: a client that supplies only (no installation) is `flags.installation` (#355) plus wording keys, not `if (client === 'arvex')`. Arvex dealer mode later = `flags.dealerMode` plus Medusa customer groups and price lists. A CI grep fails the build if a client id appears in code outside `clients/`.

## Consequences

- Isolation is strong and simple: a bug or breach in one installation cannot read another's data (#128 tests prove it).
- Hosts scale per client (one each; free tiers only, owner rule 3 Dec 2026). Arvex may share TMEBD's host as separate Compose projects (Build Plan option, #128); see `environments.md`.
- Upgrades are a deploy loop, not a single deploy. Schema migrations run per installation; the deploy script runs them before switching traffic.
- No cross-client reporting or super-admin. That is deliberate (HANDOFF §2, decision 9). If we later sell billing/plans (admin-panel-spec §5.12), it is a separate small service, not a shared DB.

## Left out on purpose

- Multi-store switcher, super-admin view, cross-client dashboards.
- Per-client code forks or plugins. A client that needs real custom code is a product decision for the owner, not a config option.
- Runtime upload of arbitrary themes or CSS. Theme & Layout offers curated presets only (HANDOFF §2.3).

## Sources

- HANDOFF.md §2 (decisions 1–3, 9, and the table of roles); WORKFLOW.md §2.
- Next.js environment variables (build-time inlining of `NEXT_PUBLIC_`): https://nextjs.org/docs/app/guides/environment-variables (see version table in `../README.md`).
