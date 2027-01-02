# Uptime monitoring (issue 110)

Free, no sign-up. A GitHub Actions workflow (`.github/workflows/uptime.yml`) probes every live shop from outside, every 10 minutes. It does not touch the servers. It complements, and does not replace, the server-side heartbeat and log alerts (`HEARTBEAT_URL`, `ALERT_*`, Sentry).

## What is checked

`tools/uptime/check.sh <domain>` runs these one after the other (15 s timeout each, slower than 8 s counts as a failure, `UPTIME_MAX_SECONDS` changes that):

| Check        | URL                                 | Passes when                                                                                           |
| ------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| home         | `https://<domain>/`                 | 200                                                                                                   |
| shop-status  | `https://<domain>/api/status`       | 200 (see below)                                                                                       |
| api-health   | `https://api.<domain>/health`       | 200 (the backend's process runs; says nothing about the database or Redis)                            |
| sitemap      | `https://<domain>/sitemap.xml`      | 200                                                                                                   |
| certificate  | the shop's TLS certificate          | ends in 14 days or more (`UPTIME_CERT_DAYS` changes that; issue 29)                                   |

**`/api/status` (issue 1872) says whether the shop reaches its backend, database and Redis.** It answers 200 `ok` only when the shop reaches the backend and the backend reaches its database and Redis; else 503 `unavailable`, after about 4 seconds at most. It is never cached at Cloudflare or in a browser. The shop keeps one answer for 5 seconds for everybody, so calling it often costs the servers nothing. It does not say which part is down, because anyone can open it: look on the server ([incident.md](incident.md), "Admin and checkout fail, pages still show"). It does not cover the worker (emails and other background work), a full disk, search, payment providers or couriers, and it still answers `ok` while the maintenance page is on (then `home` fails). A short 503 during a deploy is normal.

A shop on a release from before `/api/status` answers 404 there. `check.sh` then asks `/api/cart/summary` as it did before, and the line is named `cart-summary`; after 31 Jan 2027 a 404 is a failure (issue 1886). That older check only proves that the shop's own process runs: without a cart it answers 200 without asking the backend.

## Which shops are watched

A client is watched when its `clients/<id>/client.json` has `"monitoring": true` (the flag defaults to false). The domain checked is the first entry of `domains`. Set the flag in the PR that goes live, and leave it off while the shop is behind Cloudflare Access (it would report a false outage). No client name is written in the workflow.

## What happens on failure

- The workflow remembers the last run's result per domain in a one-day artifact.
- **Two failing runs in a row** (about 10 to 20 minutes) open one issue `Incident: <domain> is down`, label `incident`, listing the failing checks, HTTP code and seconds. Further failing runs add a comment to the same issue.
- **The first passing run** after that comments "Recovered" and closes the issue.
- A single failed run does nothing, so a short blip or one slow answer does not page anyone.

## The pager: an external monitor (issue 29)

GitHub runs scheduled workflows when it has capacity: on 13 Dec the 10-minute schedule ran once in about 19 hours. So this workflow is a safety net, and **a free external monitor is the pager**. The owner sets it up once per live shop, in their own account (alerts go to them).

**UptimeRobot** (free plan: 50 monitors, 5-minute checks, email and app alerts, certificate expiry):

1. Sign up at uptimerobot.com with the owner's email; install the UptimeRobot app on the phone and allow notifications.
2. Add these monitors, interval **5 minutes**, alert contact the owner's email and app:

   | Type    | URL                                 | Setting                                                               |
   | ------- | ----------------------------------- | --------------------------------------------------------------------- |
   | Keyword | `https://<domain>/`                 | keyword must **exist**: the shop's name as on the page (e.g. `Arvex`) |
   | HTTP(s) | `https://api.<domain>/health`       | the backend's process runs                                            |
   | HTTP(s) | `https://<domain>/api/status`       | see `/api/status` above; open it once first, it must say `ok`         |
   | HTTP(s) | `https://<domain>/sitemap.xml`      |                                                                       |

   A monitor made earlier for `/api/cart/summary` is replaced by the `/api/status` one: it stays green while the backend is down.

   On the first monitor tick **SSL expiry reminder** (and, if offered, domain expiry).

3. Test once: add a temporary HTTP monitor for `https://<domain>/this-page-does-not-exist` (answers 404), wait for the alert email and app push (within 5 to 10 minutes), then delete it. Note the date in issue 29.
4. Name the on-call person in issue 29 (who gets the alerts, who is the backup).

If Cloudflare ever challenges the monitor (403), add a WAF skip rule for UptimeRobot's published IP list in the zone, rather than loosening bot protection.

## Getting the email

GitHub emails the repo's watchers when an issue opens and when it gets a comment.

1. The owner opens the repo, **Watch**, **Custom**, ticks **Issues**, and saves (or **All activity**).
2. GitHub, Settings, Notifications: Email on, and the right address as the notification address.
3. For a phone alert, install the GitHub mobile app and allow notifications.

## Good to know

- GitHub's smallest cron interval is 5 minutes and runs can start several minutes late when GitHub is busy. Scheduled workflows are paused after 60 days without repo activity (GitHub re-enables them on any push). Treat this as a safety net with about 10 to 20 minutes' delay, not a pager.
- If Cloudflare ever challenges GitHub's data-centre IPs (HTTP 403 with a challenge page), the checks fail with 403. Add a Cloudflare WAF skip rule for the user agent `technova-uptime-check`, in a zone you own, rather than loosening bot protection.
- Run it by hand: Actions, Uptime, Run workflow. Locally: `tools/uptime/check.sh <domain>`.
- A real incident: follow [incident.md](incident.md).

## Server alerts by email: failed background work and a full disk (issues 25, 31)

Two cron scripts on the server email the owner (`ALERT_EMAIL_TO`) over the SMTP account in the env file (`ALERT_SMTP_*`, the same for both). `deploy.sh --first-install` installs both lines; they run from the repo clone on the server, so a changed script comes into use when the clone is put on a release that contains it: `git -C <repo> fetch -q --tags origin && git -C <repo> checkout -q vX.Y.Z` (the clone sits on a tag, so `git pull` fails).

```cron
*/5 * * * * <repo>/infra/scripts/log-alerts.sh /srv/<project> >> /srv/<project>/log-alerts.log 2>&1
*/15 * * * * <repo>/infra/scripts/disk-alert.sh /srv/<project> >> /srv/<project>/disk-alert.log 2>&1
```

An installation made before 24 Dec 2026 has only the first line. Add the second once, as the deploy user: `git -C <repo> fetch -q --tags origin && git -C <repo> checkout -q vX.Y.Z` with a release that contains `disk-alert.sh`, then `crontab -e` and paste the `disk-alert.sh` line with the real paths (copy them from the `log-alerts.sh` line already there).

**Failed background work (`log-alerts.sh`).** The worker tries an event again when one of its subscribers throws: 5 attempts in all, 5, 10, 20 and 40 seconds apart, and only the subscribers that failed run again. After the last attempt it logs one line, `[jobs] ALERT subscriber failed after 5 attempt(s): event=… subscribers=… ids=…` (names and record ids only), and the next run of the script emails it. A scheduled job is not tried again by Medusa: it runs at its next scheduled time. Each failed run is logged (`Scheduled job <name> failed with error: …`) and the email lists the job names with a count. Both lines are logged at error level, so they also reach the error tracker when `SENTRY_DSN` is set.

**A lost activity log row (`log-alerts.sh`).** When a staff change was saved but its activity log row could not be written after every try, the backend logs `[audit] ALERT: entry lost after 5 attempts: action=… id=… entries=…` (the action, the record id and how many entries were lost; a save of several records has `id=none`) and the same script emails it. At most one such email an hour, with up to 500 lines: the others wait in `/srv/<project>/log-alerts.audit-held` and go out after the hour. An older release of the script does not read that file: after going back to one, read it by hand (its lines go out when the newer script runs again). The line after it in the log (`[audit] lost entry: …`) names the staff member's id and the kind of error. Check the record in admin and the database's health; the row itself cannot be made afterwards.

**Many email stops by one staff member (issue 1738).** `[audit] ALERT: more than 30 email stops in an hour by staff=…` means that one staff sign-in tried to stop emails for more than 30 addresses in an hour; the rest were refused. It is logged once an hour for each staff member and mailed as above. Find who it is by the id in the Activity log and ask them; if it was not them, switch the account off ([incident.md](incident.md)). Which addresses were stopped is not kept in readable form.

**Requests wait long for a database connection (`log-alerts.sh`).** Each backend process has 10 database connections. While a request has waited more than 5 seconds for one, it logs `[database] a request has waited more than 5 s for a connection: … waiting, … of 10 in use` at most once a minute, and the email names it at most once an hour. Look at what ran at that time: `docker logs --since 30m <project>-medusa-server-1 2>&1 | grep -B20 -A3 '\[database\]'`.

What to do with an email about failed work:

- Find the cause in the worker's log around that time: `docker logs --since 30m <project>-medusa-worker-1 2>&1 | grep -B3 -A3 "<event or job name>"` (each failed attempt is a warning with the error).
- An order email is not lost by this: emails are stored and sent again by the `retry-failed-emails` job ([order-emails.md](order-emails.md)). Search is repaired by [search-reindex.md](search-reindex.md).
- Failed events stay in Redis for 7 days (the newest 500 at most), finished ones are removed at once. To see them: `docker exec <project>-redis-1 redis-cli zrevrange RedisEventBusService:events-queue:failed 0 20`, then `hgetall RedisEventBusService:events-queue:<id>`.
- **One failed run of a scheduled job needs no action** (issue 25). It is not tried again at once, but the next run does the work that was missed: emails, courier status and pickup holds within 15 minutes, the clean-ups, the search rebuild and the reports the next night. Two things wait longer: a pickup order whose cancel failed is tried again after a day, and a flash deal whose pages could not be refreshed at its start or end follows with the next price or stock change. If the same job is in the next email too, look for the cause.
- Jobs that handle their own error are in the same email, under "logged an error of their own", each at most once an hour. The email names the job; the reason is in the worker's log: `zgrep -h "failed\|not cancelled" /srv/<project>/container-logs/medusa-worker.*`. Not emailed, because it is normal life: a pickup order that is skipped while staff change it, a stock alert that is put back in the queue, and one parcel whose courier did not answer (asked again after 15 minutes).
- A scheduled job that fails every time emails on every run of the script until it is fixed.
- `[jobs] ALERT stock: no stock location is linked to the shop's sales channel` (issue 1761): the cart refuses every tracked product, while the pages keep showing the stock. In the admin open Settings → Locations & Shipping → the shop's location → Sales channels and add the shop's channel (`web`). The email comes about once an hour until it is linked; pages and search then refresh by themselves.
- `[jobs] ALERT phonepass reset not finished: ids=cus_…`: a customer chose a new password with a reset link, but the work that goes with it (signing out other devices, checking Google sign-in) failed twice. While the cause lasts, this customer can't sign in with the password. The line after it in the server's log (`docker logs --since 30m <project>-medusa-server-1 2>&1 | grep "reset not finished"`) has the error's code or name; check that the database runs, has disk space and answers. Nothing has to be repaired by hand: once the cause is gone, the customer's next sign-in with the new password, or a new reset, finishes it.

**Full disk (`disk-alert.sh`).** Checks the filesystems of `/`, Docker's data directory (the Postgres, Redis and Meilisearch volumes, images and container logs) and the installation folder. It emails once when one is over `ALERT_DISK_PERCENT` (default 80), once more if another filesystem goes over, and once when all are back under. It is silent in between: the state is in `/srv/<project>/disk-alert.state`. `ALERT_DISK_PATHS` (comma-separated) replaces the list, for a host with a separate data disk. Then follow "Disk full" in [incident.md](incident.md).

The same script keeps the cron logs (`backup.log`, `log-alerts.log`, `disk-alert.log`, `backup-freshness.log`) to 7 days: once a day each is set aside as `<name>.log.<date>`, and dated copies older than 7 days are deleted. `deploy.log` is kept whole.

**Container logs, 7 days (`keep-logs.sh`, issue 31).** Docker keeps container logs by size (10 MB × 5 files per container) and drops them with the container, so with every release. `disk-alert.sh` therefore runs `keep-logs.sh` every 15 minutes, and `deploy.sh` runs it just before it replaces the containers and before it goes back to the previous release. It copies what is new to `/srv/<project>/container-logs/<service>.<date>.log`, compresses earlier days and deletes files older than 7 days. The folder stays under `KEEP_LOGS_MB` (default 1000 MB), and Caddy's logs under half of that: over it the oldest days go first. With less than 1 GB free on the disk nothing is added. Search all days of one service, for example the backend:

```sh
zgrep -h "<text>" /srv/<project>/container-logs/medusa-server.*
```

What an old container writes in its last seconds, while a release replaces it, is not kept. An installation without the `disk-alert.sh` cron line (above) saves its logs at a release only.

**Test on the server (once per installation, not done yet):** add `ALERT_DISK_PERCENT=1` to the env file, run `<repo>/infra/scripts/disk-alert.sh /srv/<project>`, and check the email arrives; run it again (no second email); remove the line, run it again (one "back under" email). Note the date in issue 31.

## Slow pages: edge, tunnel or origin? (issue 1582)

Caddy writes one JSON line per shop request with `status`, `size` and `duration` (seconds spent at the origin, storefront included). Client address, headers and the query string are dropped. Compare it with the time a browser or `curl -w` saw:

```bash
# Requests that took over 2 s at the origin in the last 30 minutes.
docker logs --since 30m <project>-caddy-1 2>&1 | grep '"duration"' \
  | python3 -c 'import sys,json; [print(r["ts"], round(r["duration"],2), r["status"], r["request"]["uri"]) for r in map(json.loads, sys.stdin) if r["duration"] > 2]'
```

- Slow in `curl`, fast in Caddy's log: the time went to Cloudflare or the tunnel. Check `docker logs <project>-cloudflared-1` for connection warnings. The tunnel uses HTTP/2 over TCP (`--protocol http2`), because QUIC (UDP) kept timing out on arvex-prod.
- Slow in Caddy's log too: the storefront or what it waits on (Medusa logs each request's `duration` in ms; `docker stats --no-stream`, `free -m`).
- Keep other projects off a production host: their services compete for the same CPU, memory and swap (on arvex-prod a second project's MySQL filled the swap).
