# Runbooks

Short step lists for running one client installation. Design and background: `infra/README.md` and `docs/architecture/environments.md`. Commands come from `infra/scripts/*` and the READMEs.

**Status, 18 Dec 2026:** the Arvex installation is live and deploy, rollback-by-redeploy, reindex and Cloudflare Access have been run on it. There is **no separate staging** (one installation per client, HANDOFF); steps still marked **unverified** have not been run on a real server yet. Fix the runbook in the same sitting when a step turns out different.

| Runbook | Use it when |
|---|---|
| [incident.md](incident.md) | Something is wrong and you need to know where to start |
| [monitoring.md](monitoring.md) | How the free uptime checks work, adding a live shop, getting the alert email (issue 110) |
| [deploy.md](deploy.md) | Releasing a version to staging, then production |
| [medusa-upgrade.md](medusa-upgrade.md) | Releasing the Medusa 2.25.5 upgrade; the deploy stops because of products the shop would leave out; an order's amount due is wrong after a refund |
| [rollback.md](rollback.md) | A release is bad |
| [new-admin.md](new-admin.md) | Switching the new admin at `panel.<domain>` on or off, its Cloudflare steps, its logs and memory (issue 2308) |
| [postgres-upgrade.md](postgres-upgrade.md) | `deploy.sh` says the release brings a newer Postgres; going back after that move; deleting the old data |
| [security-builder.md](security-builder.md) | Before switching on the Security builder, and before going back to a release that does not have its saved packages (issue 609) |
| [maintenance.md](maintenance.md) | Closing the shop for a short time (planned work) |
| [backups.md](backups.md) | The "no successful backup" email arrived; setting up backup retention in R2; checking that backups run |
| [restore.md](restore.md) | Data is lost or wrong, or for the restore drill |
| [new-client.md](new-client.md) | Setting up a shop for a new client: accounts, server, the first day in the admin (issue 2143), and the checks that shops cannot open each other (issue 128) |
| [catalogue-first-import.md](catalogue-first-import.md) | Loading the catalogue into a new installation on a server (first import) |
| [catalogue-reimport.md](catalogue-reimport.md) | Refreshing prices from the ERP **before** launch |
| [search-reindex.md](search-reindex.md) | After a deploy or import, or when search shows stale products |
| [cache-purge.md](cache-purge.md) | A new price, stock state or setting does not show on the shop |
| [audit-db-role.md](audit-db-role.md) | The audit log's own DB role: the deploy warns that its setup failed, the hash chain reports a break, a migration changes `audit_entry`, or the protection must be rolled back (issue 669) |
| [theme-preview.md](theme-preview.md) | A theme preview link does not open, was shared by mistake, or the preview bar stays |
| [rotate-secrets.md](rotate-secrets.md) | Someone leaves, a secret may have leaked, or once a year |
| [order-emails.md](order-emails.md) | Customers or staff say order emails do not arrive |
| [half-cancelled-orders.md](half-cancelled-orders.md) | A cancel or refund ended with an error; once after deploying the fix for it (issue 230) |
| [unfinished-orders.md](unfinished-orders.md) | Staff are told that an order was not finished (issue 1976) |
| [products-without-shipping-profile.md](products-without-shipping-profile.md) | A product, and every cart with it, cannot be ordered; once after deploying the fix for it (issue 1866) |
| [deleted-locations.md](deleted-locations.md) | System status says that a deleted location is still linked; once after deploying the fix for it (issue 2027) |
| [unused-private-files.md](unused-private-files.md) | List files in the private storage that no ticket or quotation uses (only lists, issue 1954) |
| [courier-api.md](courier-api.md) | Switching Pathao or Steadfast booking on or off; a booking fails |
| [couriers-go-live.md](couriers-go-live.md) | A courier's merchant account is ready: keys to get, where to enter them, test checklist |
| [go-live.md](go-live.md) | Opening a shop to the public (single server, lock removed), for every client |
| [admin-access.md](admin-access.md) | **Admin access:** the admin address, first login, password reset, and where Cloudflare Access fits (issue 277) |
| [cloudflare-access.md](cloudflare-access.md) | Giving or removing admin access; staff cannot open the admin |
| [security-scan.md](security-scan.md) | Before launch and after big releases: dependency audit and a ZAP baseline scan of staging |
| [personal-data-requests.md](personal-data-requests.md) | A customer asks for a copy of their data, or for it to be deleted |
| [google-sign-in.md](google-sign-in.md) | Turning on "Continue with Google" for customers: the Google OAuth client and its redirect URI |
| [product-feeds.md](product-feeds.md) | Connecting Google Merchant Center or the Meta catalogue to the shop's product feeds |
| [analytics-go-live.md](analytics-go-live.md) | Switching on GA4, the Meta Pixel + Conversions API and Merchant Center for a shop: which IDs to create, where to enter them, GA4 custom dimensions, how to test |
| [ga4-ai-channel.md](ga4-ai-channel.md) | Once per shop after GA4 is live: the "AI answers" channel, AI source dimension and saved explorations (issue 561) |
| [ga4-web-vitals.md](ga4-web-vitals.md) | Once per shop after GA4 is live: custom definitions and the "Web Vitals by page type" report (issue 555) |
| [seo-weekly.md](seo-weekly.md) | Every week once a shop is live: Search Console, Bing, SEO Center checks (issue 562) |

Who may hold which access, and the checklists for a person joining or leaving: [../access/access-matrix.md](../access/access-matrix.md), [../access/onboarding.md](../access/onboarding.md), [../access/offboarding.md](../access/offboarding.md).

## Rules that apply to every runbook
- **Production needs the owner's approval** before a deploy, and before anything destructive (`restore.sh`, `docker volume rm`, `down -v`). Staging first, always.
- One installation = one folder on the host: `/srv/<project>` (`tmebd-staging`, `tmebd-prod`). Never copy a file, key or dump between installations or between clients.
- Secrets live in `/srv/<project>/.env` (mode 600) and the vault. Never paste one into a chat, an issue or a commit. This repository is public.
- Write down what you did and when (issue comment or the launch log). `deploy.sh` logs to `/srv/<project>/deploy.log`.

## The shell helper used below
Run on the host as the deploy user. `dc` is the same call `deploy.sh` makes (`compose()` in `infra/scripts/deploy.sh`), for the release that is live now.

```sh
P=tmebd-staging                               # the project: tmebd-staging or tmebd-prod
V=$(cat /srv/$P/current-release)              # the live version, e.g. v0.1.0
dc() { RELEASE="$V" docker compose -p "$P" -f "/srv/$P/releases/$V/infra/compose.prod.yaml" --env-file "/srv/$P/.env" "$@"; }

dc ps                                         # what is running, and is it healthy
dc logs --since 15m medusa-server             # also: medusa-worker, storefront, caddy, cloudflared
```

Always go through `dc` or the scripts with the real env file. Do not leave a comment after an empty value in the env file: Docker Compose would take the comment as the value.

Services: `postgres`, `redis`, `meilisearch`, `medusa-server`, `medusa-worker`, `storefront`, `caddy`, `cloudflared` (and `admin` when switched on, [new-admin.md](new-admin.md)).
