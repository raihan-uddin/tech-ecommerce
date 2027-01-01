# Incident: where to start

**Who to call** (lead, owner, client owner, hosting, email provider, couriers): the contact sheet is kept in the vault, not in this public repository. The on-call person for launch week is named there. **To do before launch: the owner fills the sheet and names the on-call person.**

## First five minutes
1. Say in the team channel that you are looking, so two people do not change things at once.
2. Look before you change anything (helper `dc`: [README.md](README.md)):
   ```sh
   dc ps
   dc logs --since 15m medusa-server medusa-worker storefront caddy cloudflared | tail -200
   tail -50 /srv/$P/deploy.log
   ```
3. Did it start right after a deploy? Go to [rollback.md](rollback.md). Do not debug on production first.

## By symptom
| Symptom | Likely place | Do |
|---|---|---|
| Shop and admin both unreachable, Cloudflare error page | `cloudflared` or the host | `dc ps`; `dc logs cloudflared`. Host down: restart it from the provider console; every service has `restart: always`. |
| Shop shows the error page, admin works | `storefront`, or the storefront cannot reach `medusa-server` | `dc logs storefront`. `dc restart storefront` is safe. |
| Storefront restarted on its own (`RestartCount` above 0) | `storefront` | `dc logs storefront \| grep "process:"`: the start line shows the memory limits, `process: memory high` warns before a memory kill, `process: exit code …` / `SIGTERM received` say how it ended. No `process:` line before the new start line means a SIGKILL (Docker, or the container's memory limit). The healthcheck (`/api/health`) does not depend on the backend, so a crash, not a slow backend, makes it fail (#1306). |
| Admin and checkout fail, pages still show | `medusa-server`, `postgres` or `redis` | `dc logs medusa-server`. Readiness names the broken dependency: `dc exec -T medusa-server node -e "fetch('http://127.0.0.1:9000/ready').then(r=>r.text()).then(console.log)"` |
| Staff see "Sign-in is not possible right now" (503); Google sign-in fails; shoppers see "Please try again in a moment" in the cart or at checkout; pages still show | `redis` | `dc ps redis`, `dc logs redis`, then `dc up -d redis`. Redis writes to disk, so open sign-ins, queued emails and locks are still there after a restart. Nothing was ordered and carts are unchanged; an outage of a few seconds only makes an order wait. An order that already had its stock when Redis went away is placed; its emails go out when Redis is back, so do not restart `medusa-server` in the meantime (log line to look for: "Not done after the Redis outage"). Customers' own sign-in with a mobile number goes on. Saving a price, a campaign, or a promotion and its dates needs Redis too: until it is back staff see that another save is still running (409), and nothing is saved. |
| Search or category pages empty or stale | `meilisearch` | [search-reindex.md](search-reindex.md). The storefront falls back to the Store API when search is not configured. |
| Orders arrive but no emails | email provider, connector, worker | [order-emails.md](order-emails.md) |
| Staff cannot open the admin (403 or a Cloudflare login loop) | Cloudflare Access | [cloudflare-access.md](cloudflare-access.md) |
| Wrong prices or stock after an import or a mistake in admin | data | Find what changed in the audit log (admin API `GET /admin/audit`, `apps/backend/README.md`). Fix it in admin if it is small. [restore.md](restore.md) is the last resort: it also removes every order placed since the backup. |
| Disk full | host | `df -h`; `docker system df`. Container logs rotate (10 MB × 5). Do **not** remove volumes. |
| Alert email "no successful backup for N h" | `infra/scripts/backup-freshness.sh` | [backups.md](backups.md): read `backup.log`, fix the cause, run a backup by hand. |
| Alert email "[audit] ALERT" or many RBAC denies | `infra/scripts/log-alerts.sh` | Read the lines it quotes; treat bulk denies from one account as a possible compromised staff login: switch the account off in admin, then [rotate-secrets.md](rotate-secrets.md) if needed. |
| Alert email "disk over 80%" | `infra/scripts/disk-alert.sh` | "Disk full" above; one more email comes when it is back under ([monitoring.md](monitoring.md)). |
| Alert email with "failed job(s)" | `medusa-worker` | An event's subscribers failed 5 times, or a scheduled job failed: [monitoring.md](monitoring.md), "Failed background work". |

## Not available at launch
- **Maintenance page:** there is no switch for one. If the shop must be closed, the owner decides; the options are a Cloudflare rule (**unverified**, not set up) or leaving the error page.
- **Switching a payment method off:** launch has cash on delivery and pay at showroom only (no online gateway to fail).
- **Courier API down:** couriers are booked by hand on the courier portal at launch; nothing in the shop depends on a courier API.

## Afterwards
Write a short note on the issue: what broke, when, what fixed it, what to change so it does not happen again. Update the runbook you used.
