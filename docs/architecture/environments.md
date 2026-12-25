# Environments, configuration and deployment (TMEBD)

- **Status:** Proposed (3 Dec 2026), for the 10 Dec 2026 launch. Covers **TMEBD only**; Arvex repeats it with its own `clients/arvex/`, secrets and host (ADR 0004).
- **Owner rules (HANDOFF §2, 3 Dec 2026):** free and open-source software and free tiers only; the host is chosen later, so the stack must run on **any Linux host, amd64 or arm64** (for example an 8 GB VPS or Oracle Cloud Always Free ARM, 4 cores / 24 GB); accounts are in the client's name, and we have delegated access.
- **Owner agent:** devops-engineer. **Related:** ADR 0004 (isolation), ADR 0006 (memory budgets), issues #4, #11–#16, #18–#32, #119–#128.

## 1. The three environments
| | Local (developer Mac) | Staging (TMEBD) | Production (TMEBD) |
|---|---|---|---|
| Purpose | build and test | release check on real infrastructure with sandbox data | live shop |
| Where | Docker Compose for services; apps run with `pnpm dev` (Homebrew Node 26) | a **second Compose project** `tmebd-staging` on the production host. On a 24 GB host it runs all the time. On an 8 GB host it is started only to verify a release, then stopped. | Compose project `tmebd-prod` on the chosen host |
| Domain | `localhost` ports | `staging.tmebd.com`, `api-staging…`, `admin-staging…` (CMS at `/cms`), all behind Cloudflare Access (no public access; `noindex` header) | `tmebd.com` (`www`), `api.`, `admin.` (CMS at `/cms`), `media.` |
| Data | 20 fixture products (`pnpm seed:test`) + optional import from the local MySQL ERP DBs | a copy of the import; test orders; sandbox keys only | real catalogue, real orders |
| Database | Postgres container, DBs `medusa`, `payload` | own Postgres container and volume (never shares prod's) | own Postgres container and volume |
| Media | MinIO bucket `media-local` (R2 stand-in) | R2 bucket `tmebd-staging-media` | R2 bucket `tmebd-media` via `media.tmebd.com` |
| Email | Mailpit container (catches all mail) | email provider in sandbox/test mode or Mailpit | Brevo or Resend free tier, configured in Admin → Integrations |
| Admin access | local login | Cloudflare Access (our team + TMEBD owner) | Cloudflare Access (TMEBD staff list + named team members) |

## 2. Production stack (one Compose project, any host)
```mermaid
flowchart LR
    CF["Cloudflare (free plan)<br/>DNS, CDN, WAF, Access, Tunnel"] -->|"Cloudflare Tunnel<br/>(no open inbound ports)"| CFD[cloudflared]
    subgraph host["Host: 8 GB VPS or 24 GB ARM, Docker + Compose"]
      CFD --> CADDY[caddy :80<br/>host + path routing]
      CADDY --> SF[storefront]
      CADDY --> MS[medusa-server]
      SF -->|server-side search| MEI[meilisearch]
      MW[medusa-worker]
      PG[(postgres 17)]
      RD[(redis 8 / valkey)]
      BK[backup cron]
    end
    BK --> R2B[(R2 tmebd-backups)]
    SF & MS --> R2[(R2 tmebd-media)]
```
- **Ingress: Cloudflare Tunnel** (`cloudflared` container, free). The host opens **no inbound HTTP ports**; only SSH (key-only, named users, #123) is reachable, limited to our IPs where the host allows. This works the same on any VPS, on Oracle Cloud and even behind NAT, with no certificate on the host (TLS ends at Cloudflare, and the tunnel is encrypted). It replaces the Caddy-with-origin-certificate option. Caddy stays inside for host and path routing.
- Services and limits: see ADR 0006 §7 (8 GB and 24 GB columns). All services have `restart: always`, healthchecks, named volumes, and `logging: json-file` with rotation (10 MB × 5).
- Multi-arch: CI builds `linux/amd64` and `linux/arm64` images. Third-party images (postgres, redis/valkey, getmeili/meilisearch, caddy, cloudflare/cloudflared, axllent/mailpit) are pinned by version tag and digest.
- Compose file: one `infra/compose.prod.yaml` for staging and production; the env file sets the project name, hostnames and memory limits. Local development keeps the root `compose.yaml` (services only). `infra/scripts/deploy.sh` runs it as `docker compose -p <project> -f releases/<version>/infra/compose.prod.yaml --env-file /srv/<project>/.env up -d --wait`. Runbook: `infra/README.md`.

## 3. Configuration and secrets
Three layers (ADR 0004): `clients/tmebd/` in git → **server env file** (boot secrets) → **admin settings in the DB** (business details, theme, flags, and integration keys encrypted).

### 3.1 Server env file (`/srv/tmebd-<env>/.env`, mode 600, owned by the deploy user, never in git)
| Variable | Used by | Notes |
|---|---|---|
| `CLIENT=tmebd` | all | selects `clients/tmebd/` (same variable as local dev and CI) |
| `NODE_ENV`, `APP_ENV` (`staging`\|`production`) | all | |
| `POSTGRES_PASSWORD`, `MEDUSA_DB_PASSWORD`, `PAYLOAD_DB_PASSWORD` | postgres, apps | separate DB users per database |
| `DATABASE_URL` (Medusa), `PAYLOAD_DATABASE_URL` | apps | built from the above |
| `REDIS_URL` | medusa | password-protected Redis |
| `MEILI_MASTER_KEY` | meilisearch, deploy script | ≥ 16 bytes; only used to create the admin and search keys |
| `MEILI_ADMIN_KEY` | medusa-worker | server only |
| `MEILI_SEARCH_KEY` | storefront (Compose hands it over as `MEILISEARCH_SEARCH_KEY`, the name the app reads) | server only: the browser never gets it; search action only, limited to index `products` |
| `JWT_SECRET`, `COOKIE_SECRET` | medusa | rotate before launch (#124) |
| `COOKIE_SECRET_PREVIOUS` | medusa | optional, only after a rotation: "stop these emails" links already sent keep working (issue 1738) |
| `AUTH_MFA_ENCRYPTION_KEY` | medusa | core MFA (staff two-factor). Made at the installation, kept in the vault, never changed after somebody enrolled; every deploy warns while it is empty (issue 2138) |
| `SETTINGS_ENCRYPTION_KEY` (64 hex), `SETTINGS_ENCRYPTION_KEY_VERSION` (+ `SETTINGS_ENCRYPTION_KEY_V<n>` during rotation) | medusa | AES-256-GCM for integration keys and secret settings (`src/lib/secrets/encryption.ts`, #432). **The owner keeps an encrypted offline copy**; if it is lost, every stored key must be re-entered |
| `PAYLOAD_SECRET` | storefront | Payload session signing |
| `REVALIDATE_SECRET` | worker, storefront | HMAC for `/api/revalidate` |
| `CMS_SHOP_DB_PASSWORD` | storefront (inside `CMS_SHOP_DATABASE_URL`, built by Compose), deploy script | the shop's read-only role `payload_shop` in the CMS database (issue 586). Empty = the shop does not read the CMS |
| `CMS_REVALIDATE_SECRET` | storefront-cms, storefront | the CMS container's own HMAC for `/api/revalidate`: CMS cache tags only, 4 a minute (issue 586). Its `STOREFRONT_INTERNAL_URL` is `http://caddy:8081`, set by Compose |
| `STOREFRONT_URL` (public, `https://<DOMAIN>`), `STOREFRONT_INTERNAL_URL` (`http://storefront:3000`) | medusa | set by Compose, not in the env file: the public one goes into email and reset links, the internal one is where the backend calls `/api/revalidate` |
| `MEDUSA_PUBLISHABLE_KEY` | storefront, medusa | created by the seed; not secret, but environment-specific. The backend counts the stock of this key's sales channel (issue 1775) |
| `MEDUSA_BACKEND_URL` (internal `http://medusa-server:9000`), `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_MEDIA_URL` | storefront | `NEXT_PUBLIC_*` are baked at build time per client (ADR 0004) |
| `ADMIN_CORS`, `STORE_CORS`, `AUTH_CORS` | medusa | exact hostnames |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FILE_URL` | medusa, storefront | R2 token scoped to `tmebd-media` only |
| `S3_PRIVATE_BUCKET`, `S3_PRIVATE_ACCESS_KEY_ID`, `S3_PRIVATE_SECRET_ACCESS_KEY` (+ optional `S3_PRIVATE_URL_SECONDS`, default 300) | medusa | private bucket `tmebd-private` for exports (R2 has no per-object ACLs); token scoped to that bucket only; files are reached only through presigned URLs (`apps/backend/src/modules/file-r2`). Medusa refuses to start if it is the media bucket |
| `CF_ZONE_ID`, `CF_PURGE_TOKEN` | worker | API token with **Cache Purge** on this zone only |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | storefront (site key, public), medusa-server (secret) | Turnstile widget per client domain and environment; set both or neither (issue 34) |
| `CLOUDFLARED_TOKEN` | cloudflared | tunnel for this environment only |
| `TUNNEL_NET` (default `10.213.84`) | caddy, cloudflared | the small network these two share, so Caddy takes the visitor's address from the tunnel only; another value for a second installation on one host |
| `BACKUP_R2_*`, `BACKUP_AGE_RECIPIENT` | backup cron | write-only token on `tmebd-backups`; the age **private** key is held by the owner off-server |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | first install only | used once by `medusa user` (§4.2), then removed from the file |
| `SENTRY_DSN` (Sentry or GlitchTip; empty = off), `HEARTBEAT_URL` | apps, backup | free tiers (§6) |

`.env.example` in git lists every variable with a dummy value (#2). gitleaks runs in CI and as a pre-commit hook (#124).

### 3.2 In the admin, encrypted in the DB (owner decision)
Email provider API key at launch. Later: payment gateways, couriers, SMS, social login keys. They are entered in Admin → Integrations, encrypted with `SETTINGS_ENCRYPTION_KEY`, shown masked, and every change is audited (modules-and-apis §1.10). **Sandbox keys only on staging; live keys only on production.**

### 3.3 Where secrets are kept off-server
In the team password manager (a free tier such as Bitwarden Free or the client's own), one vault per installation: the env file, the age private key, the Cloudflare and R2 tokens. Rotation: on offboarding, on a suspected leak, and yearly (#124).

## 4. Deploy flow
### 4.1 Release (every client, staging first)
```mermaid
flowchart LR
    PR["PR to main<br/>CI: lint, typecheck, tests,<br/>build tmebd + arvex"] -->|owner merges| M[main]
    M -->|tag vX.Y.Z| CI["GitHub Actions: buildx multi-arch<br/>backend image (shared)<br/>storefront image per client"]
    CI --> REL["Images in GHCR (private)<br/>tagged vX.Y.Z"]
    REL --> STG["staging: deploy.sh vX.Y.Z<br/>backup → migrate → up → smoke test"]
    STG -->|owner OK| PRD["production: deploy.sh vX.Y.Z"]
```
- **Image transport (owner-approved, 3 Dec 2026): GHCR.** `.github/workflows/release.yml` pushes the images to the repo's private GHCR packages; the host pulls them with a classic token that has only `read:packages`. GitHub's billing docs: "Container image storage and bandwidth for the Container registry is currently free", with at least one month's notice before any change (the 500 MB / 1 GB free Packages quota applies to the other package types). If that ever changes, fall back to image tarballs on the GitHub Release (`docker save` / `docker load`).
- `infra/scripts/deploy.sh <env-dir> <version>` on the host (run by a named DevOps user over SSH; the script name is not `pnpm deploy`, which is a built-in pnpm command):
  1. pre-deploy `pg_dump` of both DBs to R2 (§5)
  2. pull images
  3. run Medusa migrations: `docker compose run --rm medusa-server medusa db:migrate`
  4. run Payload migrations (added with the storefront image)
  5. `docker compose up -d --wait` (server, worker, storefront)
  6. smoke test through Caddy: `/health` and `/ready` (home, one PDP and add to cart once the storefront exists)
  7. on failure, redeploy the previous version tag; DB rollback = restore the pre-deploy dump (runbook #28)
- Expected downtime: a few seconds while containers restart. Cloudflare keeps serving cached pages. Zero-downtime deploys are left out.
- **Arm64 builds:** CI uses QEMU emulation through buildx (slow but free), or native arm64 runners if the plan provides them (**unverified** for private repos).

### 4.2 First install (one bootstrap path)
1. Create the host, the Cloudflare zone and tunnel, the R2 buckets and tokens (all in TMEBD's name, #119–#121).
2. Write the env file from the vault. Generate `SETTINGS_ENCRYPTION_KEY` once (`openssl rand -hex 32`) and give the owner an encrypted offline copy (HANDOFF §2 "Secrets backup") before any key is entered in admin. Generate `AUTH_MFA_ENCRYPTION_KEY` the same way, before any staff member sets up two-factor sign-in. `deploy.sh vX.Y.Z --first-install` runs the migrations, then **`seed`**: store, BDT region, VAT setting, sales channel `web`, the **showroom stock location**, store pickup and delivery options, the 10 roles, business settings and theme preset from `clients/tmebd/`, the publishable key, and the Meilisearch keys and index settings.
3. `npx medusa user -e $BOOTSTRAP_ADMIN_EMAIL -p $BOOTSTRAP_ADMIN_PASSWORD`. The seed assigns that user the **Owner** role. The owner signs in, changes the password, and the bootstrap variables are deleted from the env file. The wrapper is `pnpm --filter @technova/backend user:bootstrap` (it reads the env, never sources the env file as a shell script). **The Medusa user CLI only accepts the password as a command-line argument, so it is visible in the process list (`ps`) while the command runs:** run it once on the fresh host with no other users logged in, and treat that password as temporary (changed at first login).
4. Create the first Payload editor user (a CLI script) for the Content & SEO person.
5. Import the catalogue (#64), reindex search, and enter the stock count (#78, due 9 Dec).

## 5. Backups and restore (#27, #28)
| What | How | When | Retention |
|---|---|---|---|
| Postgres `medusa` + `payload` | `pg_dump -Fc` → `age` encrypt → R2 `tmebd-backups` (write-only token) | nightly 02:00 Asia/Dhaka + before every deploy | 7 daily, 4 weekly, 6 monthly |
| Server config | the env file encrypted with age, and `infra/` (already in git) | on change | same |
| Media | R2 `tmebd-media` → weekly `rclone sync` into `tmebd-backups/media/` | weekly | last 4 |
| Meilisearch, Redis | **not backed up**: rebuilt from Postgres (reindex) | — | — |

- A heartbeat ping after each successful backup; an alert if none arrives within 26 h.
- The restore drill on staging before launch (#28) is the proof that the backups work.
- Size check: the catalogue plus orders stay well under R2's 10 GB free tier for a long time. Media (≈ 1,232 products × a few images) is the largest part; it is watched monthly.

### 5.1 Audit log protection (#294, #663, #669)
The audit log (`audit_entry` in the Medusa database) is guarded in layers, so the app's own database login (stolen password, SQL injection, shell on the app container) cannot rewrite history:

| Layer | What it stops | Where |
|---|---|---|
| Append-only triggers | `UPDATE`, `DELETE` and `TRUNCATE` by anyone (the test runner's `TRUNCATE` opt-in is a session setting, and the app role has no `TRUNCATE` right anyway) | audit-log migration `Migration20261203100008` |
| Own DB role `audit_owner` (no login) owns the table and its trigger functions; the app role keeps **INSERT and SELECT only** | the app role disabling the triggers, replacing the trigger functions, changing ownership or grants, `UPDATE`/`DELETE`/`TRUNCATE` at the privilege level | `infra/postgres/audit-owner.sql`, run by `deploy.sh` after every migration as the Postgres superuser |
| The database and schema `public` owned by the Postgres superuser; the app role keeps CONNECT, TEMPORARY and CREATE on the database (Medusa's search migration needs CREATE for `pg_trgm` and `unaccent`, and skips them silently without it) and USAGE and CREATE on `public` | `DROP DATABASE` (no event trigger sees it) and, as owner of `public`, dropping any table or function in it; now the app can drop only its own objects (Medusa's migrations still work: checked on a fresh database) | same script |
| Nothing adopted blindly: only the five known functions, by exact signature, re-created from their expected definitions when their body (compared exactly), `SECURITY DEFINER`, settings, language or volatility differ; any other `public.audit_entry_*` function, an extra or disabled trigger, a rule, row security, a foreign key, inheritance or partitioning, a column of a non-built-in type, or a default, constraint or index using a non-built-in function stops the setup (one transaction: nothing changes). EXECUTE on the trigger functions for nobody; the app may execute `audit_entry_row_hash` (its inserts) and `audit_entry_verify_chain` | the app planting a `SECURITY DEFINER` function or changing the table while it still owned things (before the first setup, or between a release and the next setup), so that `audit_owner` would adopt it | same script |
| Drop guard: event trigger `technova_audit_no_drop` (superuser-owned, function in schema `technova_guard`) | any `DROP` touching the audit log, by anyone, including a superuser session by mistake; rolled back | same script |
| Schema guard: event trigger `technova_no_schema_ddl` | `CREATE SCHEMA` / `ALTER SCHEMA` by anyone but a superuser: a schema named after a superuser (`postgres`) would come first in that superuser's default search_path, and a lookalike function there would run as the superuser (CVE-2018-1058 pattern) | same script |
| Fixed `search_path` (`pg_catalog, public, pg_temp`) and schema-qualified names in every `audit_entry_*` and guard function; every superuser `psql` in the scripts and the runbook runs with `search_path=pg_catalog` | a lookalike function, operator or table the app role creates in `public` or puts first in its own `search_path` | the migrations, the scripts, the runbook |
| Hash chain: each new row stores `chain_seq` (unique), `prev_hash` and `hash` (SHA-256 over the previous hash and the row), written by a `BEFORE INSERT` trigger the app cannot bypass | evidence when someone who can still write (a superuser) changes, removes or inserts a row: `select * from public.audit_entry_verify_chain()` lists the breaks | audit-log migration `Migration20261219090000`; rows before it have no chain |
| Nightly export to R2 with bucket lock, plus the newest chain link (`<stamp>.head`) beside it and in `deploy.log` | losing history altogether; a chain rebuilt on the server no longer matches the link that already left it | `infra/scripts/backup.sh` (§5), `infra/scripts/deploy.sh` |

- Only the Postgres superuser (`postgres`, local socket inside the container, never published) can still change the log. That is the restore and rollback path, and every such change breaks the hash chain against the R2 export.
- The setup is idempotent and changes nothing that is already right, so a normal deploy takes no lock (`lock_timeout` 3 s otherwise).
- A Medusa migration that changes `audit_entry`, or creates or changes a schema, fails while the protection is on: the deploy stops before the new release starts (the old one keeps running). Run `audit-owner-release.sql`, then deploy again (the setup protects the log after the migration). Steps, rollback and checks: `docs/runbooks/audit-db-role.md`.
- `restore.sh` gives the log back to the app role before `pg_restore --clean`, leaves the superuser-only guards out of the restore, and runs the setup again on exit, whether the restore worked or not.
- Local dev and CI run without the setup: the triggers, the fixed search_path and the hash chain work the same, the app role simply still owns the table and schema `public`.

## 6. Monitoring (free tiers only)
| Need | Tool | Notes |
|---|---|---|
| Uptime + heartbeat | a free uptime service (e.g. UptimeRobot or Better Stack free) | home, PDP, `/health`, backup heartbeat. **Free-tier limits unverified.** |
| Errors | Sentry free tier (any Sentry-compatible service works: GlitchTip if the free tier is too small) | storefront + backend, server side, no personal data (`infra/README.md` "Error tracking"). **Unverified** quota. |
| Host metrics + logs | `docker stats`, Compose logs with rotation, a small cron that alerts on disk > 80 % and on container restarts | Prometheus/Grafana left out at launch |
| Job failures | the worker logs failed jobs and emails the Owner via the email connector | #31 |

## 7. Shared vs isolated
| Shared across clients | Isolated per installation (TMEBD vs Arvex, and staging vs production) |
|---|---|
| Git repo, code, CI workflows | Host or Compose project, networks, volumes |
| Backend image (same per release) | Storefront image (built per client) |
| Release tags and the deploy script | Postgres DBs and DB users, Redis, Meilisearch keys and index |
| Our team's tooling and runbooks | Cloudflare zone, tunnel, Access policy, purge token |
| | R2 buckets and bucket-scoped tokens |
| | Env file, `SETTINGS_ENCRYPTION_KEY`, JWT/cookie secrets |
| | Medusa admin users, Payload users, integration keys |
| | Backups and the age key |
| | Accounts in the client's name (#119–#122) |

Staging and production of one client share only the host (when they do). Each has its own Compose project, network, volumes, DBs, tunnel, buckets and keys. A staging bug cannot touch production data.

## 8. Left out on purpose
- Kubernetes, Swarm and a container registry.
- Blue/green or zero-downtime deploys.
- Managed databases.
- Paid monitoring and a paid secret manager.
- Terraform (one host per client; the setup checklist is enough for now).
- Prometheus/Grafana.
- A separate staging host.

## 9. Sources (checked 3 Dec 2026)
| Claim | Source | Version / date |
|---|---|---|
| Compose in production: override files, `restart: always`, single-server deploy | https://docs.docker.com/compose/how-tos/production/ | Docker docs, Dec 2026 |
| R2 free tier 10 GB-month, free egress; S3 API endpoint and `auto` region | https://developers.cloudflare.com/r2/pricing/, https://developers.cloudflare.com/r2/api/s3/api/ | 30 Oct 2026, 10 Nov 2026 |
| R2 custom domain must be a zone in the same account | https://developers.cloudflare.com/r2/buckets/public-buckets/ | 12 Nov 2026 |
| Cloudflare Access free for up to 50 users | https://www.cloudflare.com/plans/sase-zero-trust/ | pricing page (not in the developer docs) |
| Medusa server/worker split, `medusa user`, `db:migrate` | see ADR 0002 sources | docs v2.23.1 |
| Payload production migrations | https://payloadcms.com/docs/v3/database/migrations.md | v3 docs |
| Next.js standalone output for Docker | https://nextjs.org/docs/app/api-reference/config/next-config-js/output | 1 Dec 2026 |
| GHCR container storage and bandwidth currently free | https://docs.github.com/en/billing/concepts/product-billing/github-packages | checked 3 Dec 2026 |

**Unverified:**
- Cloudflare Tunnel free-plan terms. Widely documented as free, but not re-checked this round.
- Oracle Cloud Always Free ARM capacity and region availability.
- Native arm64 runners for private repos (arm64 images are built with QEMU on amd64 runners meanwhile).
- Free-tier limits of the email (Brevo/Resend), uptime and error-tracking services.
