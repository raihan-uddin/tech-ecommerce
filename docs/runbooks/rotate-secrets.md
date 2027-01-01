# Rotate secrets

Source: `infra/production.env.example`, `docs/architecture/environments.md` §3, `.env.example`, `infra/README.md`.

**When:** someone with access leaves; a secret may have leaked (pasted in a chat, committed, a lost laptop); once a year. On a suspected leak, rotate first and investigate after.

## How every env-file secret is changed
1. Generate the new value: `openssl rand -hex 32` (hex only: the scripts refuse spaces, quotes, backslashes and `$`).
2. Put it in the **vault** first, then in `/srv/<project>/.env` (keep mode 600). Where the same password also sits inside a URL (`DATABASE_URL`, `REDIS_URL`), change both places.
3. Deploy the current version again so the containers get it ([deploy.md](deploy.md)):
   `~/tech-ecommerce/infra/scripts/deploy.sh /srv/<project> "$(cat /srv/<project>/current-release)"`
4. Check the shop and the admin. Run `infra/scripts/backup.sh /srv/<project> manual` so the new env file is in the encrypted backup.
5. Staging and production have **different** values. Do one installation at a time, staging first.

## Per secret
| Secret | Extra steps and effect |
|---|---|
| `JWT_SECRET`, `COOKIE_SECRET` | Everyone is signed out (staff and customers). Login rate-limit counters start again (their keys derive from `COOKIE_SECRET`). Do it at a quiet time and tell staff. |
| `COOKIE_SECRET_PREVIOUS` | Set with every planned change of `COOKIE_SECRET`: put the **old** value here in the same deploy, so that the "stop these emails" links in emails already sent keep working. Nothing else accepts it. It holds one value; the next rotation replaces it. **If the old secret may have leaked, leave it empty**: whoever has it could stop emails for others. Old links then say that they no longer work, and the people use their account or ask the shop. What people stopped before is kept either way. |
| `REVALIDATE_SECRET` | Used by backend and storefront from the same env file; one deploy changes both. |
| `CMS_REVALIDATE_SECRET` | Used by the CMS and shop containers from the same env file; one deploy changes both. Never the same value as `REVALIDATE_SECRET`: the shop refuses it. |
| `PAYLOAD_SECRET` | CMS sessions end. |
| `CMS_SHOP_DB_PASSWORD` | The shop's read-only role in the CMS database. Every deploy sets it in Postgres, so the env file and one deploy are enough. Letters and digits only. |
| `REDIS_PASSWORD` (+ `REDIS_URL`) | Redis restarts with the new password in the same deploy. **Unverified.** |
| `POSTGRES_PASSWORD`, `MEDUSA_DB_PASSWORD`, `PAYLOAD_DB_PASSWORD` | The env file sets these **only when the database is first created**. Changing the file alone locks the apps out. Change the role's password in Postgres first (`dc exec -it postgres psql -U postgres`, then `\password medusa`), then the env file and its URL, then deploy. **Unverified: try on staging.** |
| `SETTINGS_ENCRYPTION_KEY` | Encrypts the integration keys stored in the database. Put the new key in `SETTINGS_ENCRYPTION_KEY`, raise `SETTINGS_ENCRYPTION_KEY_VERSION` by one, and keep the old key as `SETTINGS_ENCRYPTION_KEY_V<old version>` (`infra/production.env.example`). Deploy, then save every integration again in admin (at launch: the email connector only) so it is stored under the new key; after that remove the `_V` line and deploy once more. Compose passes `_V1` to `_V3`. Replace the owner's offline copy too. **Unverified on a host.** |
| `AUTH_MFA_ENCRYPTION_KEY` | **Do not rotate it.** It encrypts the two-factor setup of every staff member. With another key the codes from their app stop working; only recovery codes still let them in, and each person needs a new setup. Changed by mistake: put the old key back and deploy. Empty until now: fill it in once ([infra/README.md](../../infra/README.md) §2 step 4). After somebody who could read it has left: [offboarding.md](../access/offboarding.md). |
| `MEILI_MASTER_KEY`, `MEILI_ADMIN_KEY`, `MEILI_SEARCH_KEY` | The two API keys were created from the master key by the first-install deploy. **No script rotates them yet. Unverified.** They are limited to the `products` index, which holds public data only. |
| `S3_*` (media and private buckets), `BACKUP_R2_*`, `CF_R2_READ_TOKEN`, `CLOUDFLARED_TOKEN` | In the client's Cloudflare account, create a new token with the **same narrow scope** (`infra/README.md` §2), update vault and env file, deploy, check (upload a product image; `backup.sh … manual`; the tunnel is up), then delete the old token. |
| `MAINTENANCE_BYPASS` | Not a standing secret: empty outside a maintenance window, a new value for each window, cleared when the shop opens again. Read by the `caddy` container only; `dc up -d caddy` applies it, no deploy needed ([maintenance.md](maintenance.md) "After every window"). |
| `TURNSTILE_SECRET_KEY` | Cloudflare → Turnstile → the widget → Rotate secret key, then env file and vault, deploy. The site key is public and is not rotated. |
| `ALERT_SMTP_PASSWORD` | Env file only. The cron job reads the file on every run; no deploy needed. |
| `SENTRY_DSN` (once error tracking, #30, is in) | Not a login, but it lets anyone send events. Replace it in the error-tracking service, then as any env value. |
| Backup encryption (`BACKUP_AGE_RECIPIENT`) | New key pair on the owner's machine: `age-keygen -pq=false -o owner-new.key`. It must be a classic key (the public key starts with `age1`, not `age1pq1`); if `age-keygen` does not know `-pq`, leave it out ([why](../../infra/README.md), §2 step 3). The public key goes into the env file. **Keep the old private key** until the backups made with it have expired (up to 180 days). |
| Email, and later payment, courier and SMS keys | Not in the env file. Create a new key at the provider, paste it into admin → Integrations, send a test, delete the old key at the provider. To take a key out without a new one: switch the connection off, save, then **Remove key** on its card, and delete it at the provider too. A payment company's key cannot be removed while a customer may still be paying (24 hours after the last unfinished payment); a new key can be saved over it at any time, so do that when a key leaked. |
| `NEXT_ACTIONS_KEY_<CLIENT>` (GitHub → Settings → Secrets and variables → Actions) | **Not in the env file and not on the server, and not really a secret**: a build key, one per client; dashes in the client id become `_` (`my-shop` → `NEXT_ACTIONS_KEY_MY_SHOP`). Make it with `openssl rand -base64 32`, keep a copy in the vault. With the same key in every release, a shop tab opened before a deploy keeps working (#1847). Next writes the key into the server files, so **whoever can download the image can read it**, as with the random key it makes when none is set. It encrypts only the values that inline server actions capture, and the shop's one inline action captures none, so a leaked key gives little today. **Keep it so: an inline server action must not capture a secret or private value** (`apps/storefront/test/inline-actions.test.ts` stops a new one). **Change it** when that rule was broken, or if you want a fresh one: replace the secret, then release a **new commit**; to build the same commit again, build without the cache (`--no-cache`), because Docker does not notice a changed key. Tabs that were open load once by themselves and ask the customer to try again. Not set = every release does that (the release log shows a notice). A wrong length stops the build. |
| GHCR pull token | New classic token with `read:packages` only; `docker login ghcr.io` again on the host (`infra/README.md` §1). |
| SSH keys | One key per person. Remove the person's line from the deploy user's `~/.ssh/authorized_keys`. The deploy user is root-equivalent. |
| People | Remove them from Cloudflare Access ([cloudflare-access.md](cloudflare-access.md)) **and** switch their admin account off. Remove them from the vault, GitHub and the Cloudflare account. Full checklist: [../access/offboarding.md](../access/offboarding.md). |

## If a secret was committed to git
Rotate it at once; the repository is public, so treat it as known to everyone. Do not rewrite history yourself: tell the lead. CI (gitleaks) and the git hooks should have blocked it; say how it got through.
