# infra/: production and staging, on any host

> **Current practice (18 Dec 2026):** one production installation per client and **no separate staging** (HANDOFF: Cloudflare's free certificate covers one subdomain level). The staging steps below stay valid for a client that adds one; today releases are checked by CI on `main` before tagging.

One Docker Compose stack per client installation and environment, on any Ubuntu 24.04 host (amd64 or arm64: a VPS or Oracle Cloud Always Free ARM). Free and open-source parts only. Design: `docs/architecture/environments.md`. Step-by-step runbooks (deploy, rollback, restore, secrets, …): `docs/runbooks/`.

| Path                               | What                                                                                                                                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose.prod.yaml`                | The stack: postgres 18, redis 7, meilisearch, medusa-server, medusa-worker, storefront (profile), caddy, cloudflared. No published ports.                                                                                                                                                 |
| `compose.local-check.yaml`         | **Laptop only:** layered on `compose.prod.yaml` to run the production stack locally without the tunnel, Caddy on `127.0.0.1:18080` (§8)                                                                                                                                                   |
| `caddy/Caddyfile`                  | Allow-list routing behind the tunnel (non-root, :8080): `DOMAIN`/`www` → storefront (no `/admin`), `cms` → Payload admin, `api` → Medusa store/customer-auth/hooks/health + two search paths only, `admin` → Medusa admin. `admin`/`cms` refuse requests without Cloudflare Access (403). |
| `access-verify/`                   | Checks the Cloudflare Access token of every `admin.` request (Medusa's admin and the CMS at `/cms`) for Caddy (`forward_auth`): signature, issuer, AUD, expiry. Zero-dependency Node script run by the stock Node image (§5a, issue 676)                                                  |
| `caddy/maintenance.html`           | The static 503 page Caddy shows on the shop hosts while `MAINTENANCE=on` (`docs/runbooks/maintenance.md`)                                                                                                                                                                                 |
| `postgres/init-users.sh`           | First start: databases `medusa` and `payload`, each with its own login role                                                                                                                                                                                                               |
| `docker/*.Dockerfile`              | Multi-arch images (built by `.github/workflows/release.yml` on a `vX.Y.Z` tag, pushed to GHCR)                                                                                                                                                                                            |
| `production.env.example`           | Every variable of the server env file, with dummy values                                                                                                                                                                                                                                  |
| `scripts/bootstrap-server.sh`      | One-time host hardening + Docker                                                                                                                                                                                                                                                          |
| `scripts/deploy.sh`                | Deploy a release: pull → backup → migrate → up → smoke test → rollback on failure                                                                                                                                                                                                         |
| `scripts/backup.sh` / `restore.sh` | Encrypted `pg_dump` to R2, env file backed up separately / restore one DB                                                                                                                                                                                                                 |
| `scripts/log-alerts.sh`            | Every 5 min (cron): emails the owner on `[audit] ALERT` log lines (at most hourly) and on bulk RBAC denies from medusa-server/worker (any free SMTP account)                                                                                                                              |
| `scripts/backup-freshness.sh`      | Every hour (cron): emails the owner when the last successful nightly backup is older than 26 hours (`docs/runbooks/backups.md`)                                                                                                                                                           |
| `scripts/lib.sh`                   | Shared env-file loader: refuses a file that is not mode 600 and never executes it                                                                                                                                                                                                         |
| `scripts/disk-alert.sh`            | Every 15 min (cron): emails the owner when a disk is over 80% full and when it is back under; keeps the cron logs to 7 days (`docs/runbooks/monitoring.md`). Runs `scripts/keep-logs.sh`, which keeps the container logs for 7 days                                                       |

Each installation lives in its own folder on the host, e.g. `/srv/tmebd-prod` and `/srv/tmebd-staging`: own env file, Compose project, volumes, tunnel, R2 buckets and keys. Nothing is shared between them but the host.

## 1. New host (once)

1. Create an Ubuntu 24.04 host in the **client's account**. On Oracle Cloud, also open nothing in the VCN security list except SSH, and note that Oracle's Ubuntu image ships its own iptables rules: check `sudo iptables -L` after the script.
2. From the provider console: `sudo bash bootstrap-server.sh deploy "ssh-ed25519 AAAA… you@laptop" [your.ip/32]`.
3. In a **new** terminal, check `ssh deploy@<host>` works before closing the first session (root and password login are now off).
4. As `deploy`: clone the repo with a read-only **deploy key** (GitHub → Settings → Deploy keys): `git clone git@github.com:raihan-uddin/tech-ecommerce.git ~/tech-ecommerce`.
5. Log in to GHCR with a classic token that has only `read:packages`: `echo <token> | docker login ghcr.io -u <github-user> --password-stdin`.

**The deploy user is root-equivalent.** Membership of the `docker` group lets it start a container that mounts `/`. Treat its SSH key like a root key: one key per named person, passphrase-protected, removed on offboarding. **Keep the GHCR packages private** (GitHub → Packages → package settings): the images contain the admin build and the whole backend.

## 2. New installation (once per client and environment)

1. Cloudflare (client's account): zone, a **tunnel** for this environment (public hostnames `DOMAIN`, `www`, `api`, `admin`, and `panel` once the new admin is switched on ([new-admin.md](../docs/runbooks/new-admin.md)), every one → `http://caddy:8080`: the tunnel reaches no other container, and `deploy.sh` stops when one points elsewhere), an **Access** policy on `admin.` (its team domain and AUD tag go into the env file, §5a; it also covers the CMS at `admin.<domain>/cms`) (and on everything for staging). Caddy refuses `admin.` requests that did not pass Access.
2. R2: a **public** media bucket (custom domain `media.`), a **private** bucket for exports and private files (no public access, no custom domain, no r2.dev URL: R2 ignores per-object ACLs, so anything in a public bucket is public), and a bucket for backups. **Checklist for the private bucket: public access (r2.dev) disabled, no custom domain** (deploy verifies it when `CF_R2_READ_TOKEN` is set, and warns loudly otherwise) with a **write-only** token (Object Write only, this bucket), and lifecycle rules: `*/db/daily/` 7 days, `*/db/weekly/` 28 days, `*/db/monthly/` 180 days, `*/db/predeploy-*` 30 days. Also add R2 **bucket locks** (retention rules): on the `db/` prefixes, at least as long as each lifecycle period; and on the `audit/` prefix for as long as audit history must be kept (e.g. 2 years, no lifecycle delete). Then a leaked token, a mistake or a compromised server cannot delete or overwrite backups or audit history that already left the host.

   **CORS rule on the private bucket.** For Products → Import the admin's browser uploads the CSV file straight to this bucket, with a signed address. Without a rule R2 refuses that, and the Import button stays grey. In the Cloudflare dashboard: R2 → the private bucket → **Settings** → **CORS Policy** → **Add CORS policy** → tab **JSON** → paste, with the installation's own admin address → **Save**:

   ```json
   [
     {
       "AllowedOrigins": ["https://admin.example.com"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   The origin has no path and no `/` at the end. Never use `*`. The rule does not make the bucket public: an upload still needs the signed address. It can take up to 30 seconds. Source: [Cloudflare, Configure CORS](https://developers.cloudflare.com/r2/buckets/cors/). **To be proven on the first real bucket:** try one import ([new-client.md § 4](../docs/runbooks/new-client.md#4-the-first-day-in-the-admin)) and write the result there.

3. `age-keygen -pq=false -o owner.key` **on the owner's machine**; the public key goes into `BACKUP_AGE_RECIPIENT`, the private key goes into the vault, never onto the server. **The key must be a classic one**, because the servers' `age` comes from Ubuntu and is older than 1.3.0 (check with `age --version`), so it cannot encrypt to the newer post-quantum keys, which `age-keygen` makes by default since version 1.4.0. `-pq=false` asks for a classic key and works from version 1.3.0. An older `age-keygen` answers `flag provided but not defined: -pq`: leave the flag out there, it makes only classic keys. **Check before you use it:** the public key starts with `age1` and has 62 characters; one that starts with `age1pq1` is the wrong kind, make another. `age` 1.4 or newer warns about classic keys when you decrypt; that is expected.
4. `mkdir -p /srv/tmebd-prod && cp ~/tech-ecommerce/infra/production.env.example /srv/tmebd-prod/.env && chmod 600 /srv/tmebd-prod/.env`, then fill it from the vault (`openssl rand -hex 32` per secret). **`AUTH_MFA_ENCRYPTION_KEY` is one of these secrets, although its line starts empty**: without it staff cannot set up two-factor sign-in, and every deploy warns. Make it once with `openssl rand -hex 32`, put it in the vault first, then in the env file, and **never change it after somebody has set up two-factor sign-in**: the codes from their app stop working at once, and only their recovery codes still let them in. Changed by mistake? Put the old key from the vault back and deploy again: the codes work as before. If the old key is lost, each person needs a new setup ([admin-access.md](../docs/runbooks/admin-access.md), "Lost phone or authenticator"). A shop that already runs without it gets it the same way, then deploy its current version again. `TUNNEL_NET` (the network of the tunnel and Caddy) must be free on the server, and different for a second installation on it; `deploy.sh` checks this before it changes anything. **Then check the file:** `~/tech-ecommerce/infra/scripts/check-env.sh /srv/tmebd-prod` says whether a deploy can read it and warns while the two-factor key is empty; it changes nothing and shows no value.
5. **Step 1 of 2:** `~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-prod v0.1.0 --first-install`. It needs Docker Compose 5.0.2 or newer and says so otherwise. It
   - creates the database, the first admin from `BOOTSTRAP_ADMIN_*` and the store (sales channel, region, showroom, delivery options, roles);
   - prints two Meilisearch keys, both limited to the `products` index: a **search-only** key for the storefront server (`MEILI_SEARCH_KEY`) and a backend indexing key (`MEILI_ADMIN_KEY`), and the shop's `MEDUSA_PUBLISHABLE_KEY`;
   - installs the cron jobs: nightly backup (02:00 Asia/Dhaka), log watch (every 5 minutes; set the `ALERT_*` SMTP values first), missing-backup check, disk watch;
   - stops there and prints what is next. The shop does not run yet: without its keys it cannot show a page.
6. **Step 2 of 2:** put the three keys into the env file and the vault, delete the values of `BOOTSTRAP_ADMIN_*`, and run the same command again, with `--first-install`. This starts everything and runs the smoke test. The last line must read `✔ v0.1.0 is live on tmebd-prod`; the shop answers 200 and shows no products yet. Check the jobs with `crontab -l`.
   - Env file values must not contain spaces, quotes, backslashes or `$`; the scripts refuse the file otherwise.
7. In the admin, before the shop opens (#800, #2143): the whole list, in its order, is [new-client.md § 4](../docs/runbooks/new-client.md#4-the-first-day-in-the-admin). None of these is filled in by the installation, or only with a start value:
   - **Settings → Business & legal:** the বাংলা address fields (until then `/bn` shows the English address), **opening hours**, **order alerts** (empty: nobody is told about a new order), **VAT**, the stock limits, and the **return days** (empty: customers cannot ask for a return);
   - **Integrations → Transactional email:** Brevo key and sender, mode **live** on production (until then the order confirmation promises an email that is never sent);
   - **Settings → Locations & Shipping:** the **delivery charges**, inside and outside Dhaka;
   - **Inventory → Stock count:** the counted **stock**, after step 8.
8. Load the catalogue: `docs/runbooks/catalogue-first-import.md` (the merged catalogue file is copied to `/srv/<project>/import/`; the server has no ERP database). Then rebuild the search index ([search-reindex.md](../docs/runbooks/search-reindex.md)): until the first reindex the index has no settings and category pages fall back to the slower Store API.

## 3. Deploy a release

1. Owner merges to `main`; tag `vX.Y.Z` → `release.yml` pushes the images (watch it finish).
2. Staging first: `infra/scripts/deploy.sh /srv/tmebd-staging vX.Y.Z`.
3. **Production only after the owner's approval**: `infra/scripts/deploy.sh /srv/tmebd-prod vX.Y.Z`.

`deploy.sh` takes the `infra/` folder from the tag itself (so compose files always match the images), pulls, runs a pre-deploy backup, runs Medusa migrations, starts everything with `--wait`, and smoke-tests through Caddy: `api./health` 200; `api./app` and `api./admin/users` 404; `admin./app` without Access 403; `/admin` on the shop host 404; the shop's home page 200 (the storefront's container healthcheck, `/api/health`, checks only the process, #1306); plus `/ready` (Postgres + Redis) inside the medusa-server container, never publicly. It also asks `https://api.<DOMAIN>/health` from outside, before and after the switch: 200 before and, after a minute of tries, 404 or 5xx afterwards counts as a failed smoke test; anything else that is not 200 (no DNS yet, Cloudflare refusing the server) is only a warning in `deploy.log`. If containers are not healthy or the smoke test fails, it starts the previous release again and exits non-zero. Deploying the same version twice only restarts containers whose config changed.

**Rollback:** `infra/scripts/deploy.sh /srv/tmebd-prod $(cat /srv/tmebd-prod/previous-release)`. If the failed release already migrated the database, restore the pre-deploy dump (§4) first.

## 4. Backups and restore

- Nightly (cron) and before every deploy: `pg_dump -Fc` of `medusa` and `payload`, streamed through `age` (owner's public key) to R2 `<project>/db/<kind>/<timestamp>/`; the env file goes to `<project>/env/` separately. Optional `HEARTBEAT_URL` ping on success. A nightly run that uploaded also writes `backup.last-success` in the env dir; `backup-freshness.sh` (hourly cron) emails `ALERT_EMAIL_TO` when it is older than 26 hours ([runbook](../docs/runbooks/backups.md)).
- The same run exports new `audit_entry` rows (JSON lines, age-encrypted) to `<project>/audit/<yyyy>/<mm>/`; the watermark is `audit-export.since` in the env dir and only advances after a successful upload.
- Manual run: `infra/scripts/backup.sh /srv/tmebd-prod manual`.
- **Restore** (drill #28 on staging before launch; a backup only counts once restored):
  1. Download the `.dump.age` file with a read-only R2 token on your machine, copy it and the owner's age key to the host temporarily.
  2. Stop the apps: `docker compose -p tmebd-staging -f /srv/tmebd-staging/releases/<v>/infra/compose.prod.yaml --env-file /srv/tmebd-staging/.env stop medusa-server medusa-worker storefront`.
  3. `infra/scripts/restore.sh /srv/tmebd-staging medusa medusa.dump.age owner.key` (asks you to type the project name).
  4. Delete the key file from the host, start the apps (`deploy.sh` with the current version) and check the shop.
  5. Delete the old data (`medusa_before_<time>`) with the command the script printed, after a few days at the latest: it holds customer data.
- Meilisearch and Redis are not backed up: reindex from Postgres.

## 5. Security headers (#34)

Each header is set in one place only:

| Header                                                                                                                                                                                                                                                                                                                                                       | Where                                                            | Why there                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Strict-Transport-Security: max-age=31536000`                                                                                                                                                                                                                                                                                                                | Caddy, `(common)`: every host                                    | One line covers the shop, `api.` and `admin.` (with the CMS at `/cms`), and it is in git. **Leave Cloudflare's own HSTS setting off** (it would replace this value). No `includeSubDomains`/`preload` until the owner confirms that every sub-domain of the client's domain is HTTPS. `media.` is served by R2, not Caddy: it has no HSTS. |
| Storefront (`DOMAIN`, `www`, and the CMS at `admin.<domain>/cms`, where Caddy leaves it in place: Medusa's policy is set on Medusa's paths only): `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` (`no-referrer` on the reset-password page), `Permissions-Policy` | `apps/storefront/next.config.ts` (`src/lib/security-headers.ts`) | The policy depends on the app (client media domain, GA4 hosts, `eval` in development only), and CI tests it on the production build without Caddy (`e2e/tests/security-headers.spec.ts`).                                                                                                                                                  |
| `api.` and `admin.`: the same four headers with `Referrer-Policy: no-referrer`, and a small CSP                                                                                                                                                                                                                                                              | Caddy, `(security_headers)`                                      | Medusa sets none. `api.` (JSON): `default-src 'none'; frame-ancestors 'none'`. `admin.`: `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`.                                                                                                                                                                 |
| `media.`: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`, and `Content-Disposition: attachment` for anything that is not an image                                                                                                                                                                                 | Cloudflare Transform Rules (below), one pair per client zone     | R2 serves the bucket, not Caddy, and Medusa can't set these per object. `media.` is same-site with `admin.`, so a file there must never run as a page (security review 12 Dec, H1).                                                                                                                                                        |

**Media host rules (set once per client zone; H1, issue 371).** Cloudflare dashboard → the client's zone → Rules → Transform Rules → **Modify Response Header** → Create rule. Replace `media.example.com` with the client's media host (`S3_FILE_URL`).

1. Name `media: no sniffing, no scripts`.
   - When incoming requests match (Edit expression): `(http.host eq "media.example.com")`
   - Then: **Set static** `X-Content-Type-Options` = `nosniff`; **Set static** `Content-Security-Policy` = `sandbox; default-src 'none'`
2. Name `media: download anything that is not an image`.
   - Expression: `(http.host eq "media.example.com" and (not any(starts_with(http.response.headers["content-type"][*], "image/")) or any(http.response.headers["content-type"][*] contains "svg")))`
   - Then: **Set static** `Content-Disposition` = `attachment`

The CSP applies only when a file is opened as a page; `<img>` on the shop is not affected. Check after setting: `curl -sI https://media.<domain>/<an image>` shows `nosniff` and the CSP and no `attachment`. The backend already accepts only JPEG, PNG, WebP, AVIF and GIF uploads, typed from their bytes (`apps/backend/src/lib/upload-types.ts`), and stores each with `Cache-Control: public, max-age=31536000` (file keys are unique); the rules guard files uploaded before that check and anything put in the bucket by hand.

**Storefront CSP trade-off.** The policy is static and allows inline scripts (`'unsafe-inline'`): Next.js puts its page data in inline scripts, and page HTML is cached at Cloudflare, so a per-request nonce would be replayed to every visitor. It still blocks scripts, frames, form posts and connections to any host not listed (own domain, `media.`, and for GA4 after consent `googletagmanager.com` / `google-analytics.com`). A new third-party script, embed or font host must be added to `security-headers.ts`, or the browser blocks it.

**Not yet verified (needs staging):** that Cloudflare passes Caddy's HSTS header through unchanged; the `admin.` policy in a browser against the real Medusa admin; real GA4 hits under the CSP (GA4 only loads on the production domain: check the browser console once after go-live, with cookies accepted); the securityheaders.com grade.

## 5a. Cloudflare Access check (issue 676)

`admin.` (Medusa's admin and the CMS at `/cms`) sits behind Cloudflare Access, and the origin checks it again: for every request on that host Caddy asks the `access-verify` service (`forward_auth`), which verifies the `Cf-Access-Jwt-Assertion` token's **RS256 signature** against the team's public keys (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, cached for an hour, refetched once for a new key id), its **issuer** (that team), its **AUD** (one of our Access applications) and its **expiry** (60 s leeway). Only then does the request reach the app. A missing, forged, expired or foreign token answers 403; if the verifier is down Caddy answers 502. It never fails open.

**Set it up (every installation, before deploying a release with this check):**

1. Zero Trust → Settings → Custom Pages: the team domain `<team>.cloudflareaccess.com`. Access → Applications → the application(s) on `admin.<domain>` (and a path-scoped one for `admin.<domain>/cms`, if any) → Overview → **Application Audience (AUD) Tag**.
2. In `/srv/<project>/.env`: `CF_ACCESS_TEAM_DOMAIN=<team>` and `CF_ACCESS_AUD=<aud>[,<aud2>]` (one tag per Access application guarding those hosts; never the shop's pre-launch lock application). **If `admin.` and `admin.<domain>/cms` are separate Access applications, list both AUD tags**, comma separated without spaces. Both are required: `deploy.sh` stops on a missing, placeholder (`change-me`) or malformed value.
3. Deploy. The smoke test checks that `admin.<domain>/app` and `admin.<domain>/cms` answer 403 without a token and with a well-formed fake one, and that the shop host answers 404 for `/cms`.
4. Check in a browser that is signed in through Access: `https://admin.<domain>/app` opens. If it shows 403, the AUD tag or team is wrong: `dc logs --since 5m access-verify` names the reason (`audience`, `issuer`, `unknown key`, `expired`, `signature`; never the token).
5. **Switching it off** (owner decision, 19 Dec 2026): `ADMIN_ACCESS=off` in the env file makes Caddy skip this check for Medusa's admin on `admin.` (only the exact value `off`; anything else keeps it); the CMS (`/cms`, `/_next`) stays behind it. Caddy reads it at start (`up -d caddy`, not a reload). The smoke test then expects Medusa's login page, still 403 on `/cms`, and logs a warning on every deploy. Order and compensating controls: `docs/runbooks/cloudflare-access.md` "Turning Access off".

A new Access application in front of this host (for example a path-scoped one for `admin.<domain>/cms`) means its AUD tag must be added to `CF_ACCESS_AUD`, then `dc up -d access-verify`. Runbook: `docs/runbooks/cloudflare-access.md`.

## 5b. Rate limits (security review L2)

Two layers. **In the backend** (`apps/backend/src/api/middlewares.ts`, per shopper IP, Redis): coupon refusals, logins, forms, order lookup, payment start, and since the 12 Dec review the heavier public reads and cart creation: `GET /store/products/:id/quantity-prices` and `/price-history` and `GET /store/filter-pages` (`/resolve`) 120 a minute each, `POST /store/carts` 60 in 10 minutes. The builder's quotes: `POST /store/builder/cctv/quote` (PDF) 20 per IP in 10 minutes, and `POST /store/builder/cctv/quote/email` ("Email me this quote", issue 603, signed in only) 5 sent emails per customer and 20 per IP an hour; both render at most 2 PDFs at once. The storefront server's own calls over the Docker network (cached pages) are not counted; public requests always reach Medusa through Caddy with the shopper's address from Cloudflare, so they never look private.

**At Cloudflare** (issue 709; set by hand in the dashboard). The Free plan allows **one** rate limiting rule per zone, so one rule covers search, the public API and the sign-in paths. Checked against Cloudflare's documentation on 24 Dec 2026 ([availability per plan](https://developers.cloudflare.com/waf/rate-limiting-rules/), [parameters](https://developers.cloudflare.com/waf/rate-limiting-rules/parameters/), [operators](https://developers.cloudflare.com/ruleset-engine/rules-language/operators/)): on Free a rule may look only at the **path** (and at "verified bot"), not at the host or the method; it counts per IP, over 10 seconds, and blocks for 10 seconds; answers from Cloudflare's cache count too.

Dashboard: the zone → **Security rules** → Create rule → **Rate limiting rules** (menu names as in Cloudflare's documentation). If the older rule `api store` exists, edit it: a second one is not possible.

- **Rule name:** `search, api and sign-in`
- **When incoming requests match** (Edit expression, paste as it is; nothing to fill in):

  ```
  (http.request.uri.path wildcard "/search") or (http.request.uri.path wildcard "/bn/search") or (http.request.uri.path wildcard "/store/*") or (http.request.uri.path wildcard "/auth/*")
  ```

  With the new admin switched on, `or (http.request.uri.path wildcard "/api/session")` is added at the end: its sign-in on `panel.<domain>` ([new-admin.md](../docs/runbooks/new-admin.md)).

- **With the same characteristics:** IP. **When rate exceeds:** `50` requests per `10 seconds`. **Then take action:** Block, duration `10 seconds`.

What each part covers: `/search` and `/bn/search` are the results pages, never cached (#700). `/store/*` is the public API on `api.<domain>`, with the builder's quote routes. `/auth/*` is the staff sign-in on `admin.<domain>` (`/auth/user/*`, `/auth/session`, `/auth/mfa/*`) and the customer sign-in API on `api.<domain>`. No other host uses these paths, so the missing host condition changes nothing. `wildcard` ignores capital letters, as Caddy and Medusa do.

Why 50 in 10 seconds: all the paths share one counter per IP, and only these paths are blocked, never the rest of the shop.

- **A shopper** makes one or two of these requests per search. **An office or a mobile network behind one address** would need about 25 searches in the same 10 seconds.
- **Staff** make a handful at sign-in. The admin itself works on `/admin/*` and `/app`, which the rule does not touch.
- **Payment gateways and couriers** post to `/hooks/*`, and a shopper returns from a payment to `/checkout/*`: not in the rule.
- **Our own servers:** the shop calls Medusa over the Docker network, never through Cloudflare. The uptime check asks `/health` and pages outside the rule; `speed-check.sh` searches three times, a second apart.

This rule only stops a flood. The strict limits stay in the backend and count by what is asked (staff sign-in: 10 a minute per IP).

Not in the rule on purpose: `/api/search/suggest` (the header's suggestions). It sends a request at almost every pause while typing, and on Free the cached answers count too, so a few people typing in one office could use up the counter and lose the results page. Cloudflare and the storefront both keep its answers for a short time.

- **Check after saving:** search twice on the shop, open a product, sign in to the admin: no error page. Then Security → Events lists what the rule blocked; the owner looks there on the first days.
- **If the dashboard refuses the expression**, change nothing else and tell the lead: Cloudflare's documentation names the allowed fields per plan, but does not say in words that `or` is allowed on Free.
- On a paid plan (Pro allows the host and two rules), add a rule for `/store/carts/` paths containing `/coupon`: 10 requests per minute per IP.

## 5b-2. Turnstile bot check (#34)

Cloudflare Turnstile (free) guards the public forms that send or create something: contact, Notify me, price alert, Request a product, guest order lookup (`/track-order`), create account, password reset link (forgot password and the profile page), reviews and questions. The storefront shows the widget in **managed mode with `interaction-only` appearance**: most shoppers see nothing, a suspicious one gets a checkbox. Its token goes to the backend in the `x-turnstile-token` header, and `apps/backend/src/lib/turnstile.ts` checks it with Cloudflare's siteverify on exactly these routes (`apps/backend/src/api/middlewares.ts`).

It is **off until both keys are set**. **The two keys always go in together** (and come out together): with only the site key the widget shows but nothing is checked; with only the secret every protected form is refused, because no token is sent. The backend sees only the secret: at start it logs `Turnstile on: … the storefront must have TURNSTILE_SITE_KEY set too` (and warns if it sees the site key without the secret). The site key is read at runtime, so the same image works on staging and production.

**Behaviour.** No token, a token Cloudflare rejects, or one solved on another host than the shop's (`hostname` in Cloudflare's answer must be the host of `STOREFRONT_URL`, i.e. `DOMAIN`, or its `www.`; this also refuses Cloudflare's always-pass test keys, which answer `example.com`): 403 `{type: "turnstile_failed"}`, and the form asks the shopper to try again (EN + বাংলা). Siteverify unreachable, timing out (3 s), answering 5xx or reporting `internal-error`: the request is **let through** and the backend logs the warning `Turnstile check skipped (…)`, so a Cloudflare outage never stops customers (look for that line if bots get through). A secret Cloudflare rejects (`invalid-input-secret`, `missing-input-secret`) is also let through, but logged as an **error** (so error tracking reports it) at most once a minute: fix `TURNSTILE_SECRET_KEY`. A token is single use; only Request a product grants its token one more use, within 5 minutes, for the "also notify me" stock alert it sends (in memory: one `medusa-server` per installation).

**Set it up (once per client, per environment):**

1. Cloudflare dashboard → Turnstile → Add widget. Name `<project>`, hostnames: the shop's `DOMAIN` (and `www.` if used); staging gets its own widget for its own `DOMAIN`, since the backend checks the host. Widget mode **Managed**. Pre-clearance: no.
2. Put `TURNSTILE_SITE_KEY=…` and `TURNSTILE_SECRET_KEY=…` into `/srv/<project>/.env` and the vault (the secret key only), then deploy the current version again.
3. Check: open `/contact` with the network tab: `challenges.cloudflare.com/turnstile/v0/api.js` loads and the form sends. A `POST` to `https://api.<domain>/store/contact` with curl, the `x-publishable-api-key` header and no token answers 403 `turnstile_failed`.

Turnstile is a security measure, not analytics: it runs without cookie consent, and only on pages with one of these forms. It is listed in the CSP (`script-src` and `frame-src https://challenges.cloudflare.com`). **Not yet verified on a real host:** the widget on the live domain and a real siteverify round trip (unit tests mock Cloudflare).

## 5c. Old URLs with a file extension (#852, from #261)

The old shop's URL shapes are not documented anywhere in the repo (and its live site is not a data source), so the Caddy rule is generic. On the shop host (`DOMAIN`), a path ending in `.html`, `.htm`, `.php`, `.asp` or `.aspx` (any case, any locale prefix) gets **one 301** to the same path without the extension, query string kept: `/about.html` -> `/about`, `/product.php?id=7` -> `/product?id=7`. `/index.<ext>` (and `/bn/index.<ext>`) goes to `/` (`/bn/`). The storefront then decides: if the admin Redirects list (`apps/storefront/src/lib/redirects.ts`, run in `src/proxy.ts`) has a rule for the stripped path, the visitor gets one more 301 to the target; if not, a normal 404. A rule in the list must therefore be written **without** the extension. The list is keyed by path, so a rule cannot match a query string: a shape like `?id=7` needs the old id mapped by hand to a path-only rule, or it ends as a 404. `/api` and `/admin` are refused first; `.xml` (sitemaps) and `.txt` are untouched. Checked with the pinned Caddy image: `caddy validate`, and a throw-away container on a spare local port answering the cases above.

## 6. Audit log owner role (#669)

`deploy.sh` runs `postgres/audit-owner.sql` as the Postgres superuser after the migrations:

- `audit_owner` (no login) owns `audit_entry` and its trigger functions; the app role keeps only INSERT and SELECT.
- The database and schema `public` belong to the superuser; the app keeps CONNECT, TEMPORARY and CREATE on the database and USAGE and CREATE on `public`.
- Only the five known functions are adopted (re-created when changed); anything else unexpected on the table stops the setup.
- Two event triggers stop anyone but a superuser dropping the audit log, or creating or changing schemas.

The deploy log records the newest hash-chain link, and the nightly backup writes it next to the audit export (`<stamp>.head`). `restore.sh` restores into a new database and protects its audit log before it becomes the live one. Every superuser `psql` here runs with `search_path=pg_catalog`. Background and layers: `docs/architecture/environments.md` §5.1; steps, checks and rollback: `docs/runbooks/audit-db-role.md`.

## 7. Rules

- Secrets live only in `/srv/<project>/.env` (mode 600) and the vault. Never in git, never in images.
- Sandbox integration keys on staging, live keys on production only.
- Never run destructive commands on production without the owner's go-ahead (`restore.sh`, `docker volume rm`, `down -v`).

## 8. Check the stack locally (before a host, or after changing images or Compose)

Run on 12 Dec 2026 (#110) on an Apple-silicon Mac, so **arm64**, like the Oracle host: both images built from the Dockerfiles, the whole first install by hand (`deploy.sh` cannot pull local images), smoke test, and the Arvex catalogue load. Everything passed after the fixes in that PR. Repeat it the same way:

1. Build: `docker build --platform linux/arm64 -f infra/docker/backend.Dockerfile -t arvex-local/backend:e2e .` and `docker build --platform linux/arm64 --build-arg CLIENT=arvex -f infra/docker/storefront.Dockerfile -t arvex-local/storefront-arvex:e2e .` (about 1.4 GB and 440 MB).
2. A throwaway env file outside the repo, from `production.env.example`: `COMPOSE_PROJECT_NAME=arvex-local`, `IMAGE_REGISTRY=arvex-local`, `DOMAIN=staging.arvexit.com` (the storefront refuses to start on a host that is not the client's domain or a subdomain), `COMPOSE_PROFILES=storefront`, `openssl rand -hex 32` secrets, the S3/R2 values empty (local file storage), `chmod 600`.
3. `dc() { RELEASE=e2e docker compose -p arvex-local -f infra/compose.prod.yaml -f infra/compose.local-check.yaml --env-file <dir>/.env "$@"; }`, then the steps of `deploy.sh --first-install` in order: `dc up -d --wait postgres redis meilisearch`, `dc run --rm --no-deps medusa-server medusa db:migrate`, the two Meilisearch keys (`create_meili_keys` in `deploy.sh`), `medusa user`, the seed and catalogue load (`docs/runbooks/catalogue-first-import.md`), `dc up -d --wait --wait-timeout 300`, the search reindex.
4. Smoke test: the checks of `smoke_test()` in `deploy.sh`, with `dc` instead of `compose`. Pages: `curl -H 'Host: staging.arvexit.com' http://127.0.0.1:18080/` (and a product, `/search?q=…`), or a browser started with `--host-resolver-rules="MAP staging.arvexit.com 127.0.0.1:18080"`.
5. Clean up: `dc down -v` removes only this project's containers, network and volumes.

**Still unverified on a real host:** the image pull from GHCR, `deploy.sh` itself end to end (its steps were run one by one), the Cloudflare Tunnel and Access in front of Caddy, R2 (media and private bucket), backups to R2 and a restore, the cron jobs, bind-mount permissions for the catalogue file (Docker Desktop hides uid mismatches), and memory and CPU on a 2-OCPU host (locally the idle stack with 1,221 products used about 0.9 GB in total).

## Error tracking (#30)

Unexpected server errors from the storefront and from Medusa (server and worker) go to a **Sentry-compatible** service. It is **off until `SENTRY_DSN` is set** in the env file.

**Which service.** Use the **Sentry free plan** (hosted; nothing to run on the host). Self-hosted GlitchTip speaks the same protocol but needs its own web, worker, Postgres and Redis containers, which the 8 GB host has no room for (ADR 0006); its hosted free plan also works. Switching later = changing the DSN. Free-plan limits (events per month, one user, retention) are **unverified: read them at sign-up**. At most 30 events a minute leave each container, so an outage cannot use up a month's quota in one night.

**Switch it on** (per installation; staging and production may share one project, events carry the environment):

1. Create the account in the client's name and one project (platform: Node.js). Copy its DSN.
2. Put `SENTRY_DSN=<dsn>` into `/srv/<project>/.env` and the vault, then deploy the current version again (containers pick up the new variable).
3. Send a test event: `docker compose -p <project> -f /srv/<project>/releases/<v>/infra/compose.prod.yaml --env-file /srv/<project>/.env run --rm --no-deps medusa-server medusa exec ./src/scripts/error-tracking-test.js` (the same script as `pnpm --filter @technova/backend error-tracking:test` locally; **not yet run in the production image**). The event must show up in the dashboard with environment `<project>` and release `<v>`.
4. In the service, keep the default "email me on a new issue" alert pointed at the on-call mailbox.

**What is sent.** Only what `error-tracking.ts` builds: error type, message, stack frames, release tag, environment (the Compose project name), client id, and the route _pattern_ (`/[locale]/checkout`, never the URL). Emails and phone-like numbers are removed from messages and messages are cut to 300 characters. Request bodies, headers, cookies, query strings, customers, IP addresses and log lines are never read. An address has no pattern to match, so the rule for code is: **never put customer data into an error message; name the field, not its value.**

**What is reported.** Storefront: errors thrown on the server while rendering a page or running a route handler or server action (`onRequestError`). Backend: every error-level log line (a request ending in 5xx, a failed job, subscriber or workflow step); 4xx answers are not errors. **Not reported:** errors that happen only in the visitor's browser (no tag, no third-party request and no DSN in the page), and a process that crashes outright (see `docker compose logs` and the uptime monitor). Storefront stack frames point into the built bundles (no source maps are uploaded); type, message and route are readable.

## Cloudflare cache purge (#23)

Catalogue HTML is cached at Cloudflare with a 60 s Edge TTL (ADR 0006 §2). On top of that, when a price, stock, product, review or settings change revalidates the storefront, the backend purges the changed pages at the edge (`apps/backend/src/lib/cloudflare-purge.ts`). It is **off until `CF_ZONE_ID` and `CF_PURGE_TOKEN` are set**; without them pages still refresh within the Edge TTL. **The zone's "Shop pages" cache rule must match `GET or PURGE`**: with a rule for GET alone Cloudflare answers success and removes nothing (`docs/runbooks/cache-purge.md` "Does the purge work?").

**What is purged.** By URL (all plans, 800 URLs a second; at most 100 URLs per request): the product page, the home page, the product's category pages, their price lists and its brand page, each in English and `/bn`. A brand's or a category's text purges its own page. A settings change (header and footer are on every page), and a send that would need more than 3 URL requests (a 500-row stock count), purge the **storefront host** in one request instead. No cache-tag purge: it needs a `Cache-Tag` header from the origin and is limited to 5 requests a minute on the Free plan. Changes are collected until 3 s pass without a new one (at most 20 s), then sent; two sends are at least 20 s apart in each process (server and worker), and what is still waiting when a process stops is sent then; a 500-row stock count measured one host purge, a price change one URL purge about 4 s after the save.

**Set it up (once per client zone, per environment):**

1. Zone ID: Cloudflare dashboard → the client's zone → Overview → API → Zone ID.
2. Token: My Profile → API Tokens → Create Token → Custom token. Name `<project> cache purge`. Permissions: **Zone → Cache Purge → Purge**, nothing else. Zone Resources: **Include → Specific zone → the client's zone**. No account permissions, no other zones. Optional: Client IP Address Filtering to the host's egress IP.
3. Put `CF_ZONE_ID=…` and `CF_PURGE_TOKEN=…` into `/srv/<project>/.env` and the vault, then deploy the current version again. Staging and production on the same zone may share the token; a second client never does.
4. Check that the purge really removes a page: `docs/runbooks/cache-purge.md` "Does the purge work?". Failures are tried once more after 2 s (after a `429` as long as Cloudflare asks, at most 60 s), then logged by the worker as `[purge] …` (`dc logs --since 15m medusa-worker | grep purge`).

Rotate the token like the other secrets (`docs/runbooks/rotate-secrets.md`); a leaked purge token can only empty the cache of that one zone.

## IndexNow (issue 523)

When an indexable product changes (price, stock, text, photo, SEO) or a category's text is saved, the backend tells the IndexNow engines (Bing, Yandex, Seznam, Naver; **not Google**, which reads the sitemaps) to re-crawl the page: `apps/backend/src/lib/indexnow.ts`, one `POST https://api.indexnow.org/indexnow` per burst (10 s quiet, at most 60 s), at most 10,000 URLs per request, the same URL at most once an hour. Only pages the shop lets search engines index are sent: the English product page (published, with a photo, not "hidden from Google") and its category pages in English and `/bn`. **Off until `INDEXNOW_KEY` is set**, and only ever sent when `STOREFRONT_URL` is one of the client's production domains (bare or `www.`), so a staging installation never pings even with the key. "Submit all" runs at most once an hour. With the CMS on, publishing an article or an info page sends its address too (English, and `/bn` when Bangla is written; `apps/storefront/src/payload/indexnow.ts`, issue 586): one request per publish, no batching, not counted in the SEO Center.

**Set it up (once per production installation):**

1. `openssl rand -hex 16`, put it in `/srv/<project>/.env` as `INDEXNOW_KEY=…` (it is public by design: no vault needed) and deploy the current version again. Both the backend and the storefront read it.
2. Check: `curl -s https://<DOMAIN>/<key>.txt` prints the key. Staging hosts never serve it.
3. Launch day: admin → **SEO Center** → **Submit all pages** sends every URL in the sitemaps once. After that, changes go on their own.
4. Status: SEO Center shows today's count and the engines' last answer (200/202 fine; 403 key file not reachable; 422 URLs not on this host; 429 too many). Failures are also logged as `[indexnow] …` by the worker.
