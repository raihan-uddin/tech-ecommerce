# Uptime monitoring (issue 110)

Free, no sign-up. A GitHub Actions workflow (`.github/workflows/uptime.yml`) probes every live shop from outside, every 10 minutes. It does not touch the servers. It complements, and does not replace, the server-side heartbeat and log alerts (`HEARTBEAT_URL`, `ALERT_*`, Sentry).

## What is checked
`tools/uptime/check.sh <domain>` runs these one after the other (15 s timeout each, slower than 8 s counts as a failure, `UPTIME_MAX_SECONDS` changes that):

| Check | URL | Passes when |
|---|---|---|
| home | `https://<domain>/` | 200 |
| cart-summary | `https://<domain>/api/cart/summary` | 200 (it answers 503 when the backend is down, so it also proves the storefront can reach the backend) |
| api-health | `https://api.<domain>/health` | 200 |
| sitemap | `https://<domain>/sitemap.xml` | 200 |

## Which shops are watched
A client is watched when its `clients/<id>/client.json` has `"monitoring": true` (the flag defaults to false). The domain checked is the first entry of `domains`. Set the flag in the PR that goes live, and leave it off while the shop is behind Cloudflare Access (it would report a false outage). No client name is written in the workflow.

## What happens on failure
- The workflow remembers the last run's result per domain in a one-day artifact.
- **Two failing runs in a row** (about 10 to 20 minutes) open one issue `Incident: <domain> is down`, label `incident`, listing the failing checks, HTTP code and seconds. Further failing runs add a comment to the same issue.
- **The first passing run** after that comments "Recovered" and closes the issue.
- A single failed run does nothing, so a short blip or one slow answer does not page anyone.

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
