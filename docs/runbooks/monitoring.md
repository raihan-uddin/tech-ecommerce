# Uptime monitoring (issue 110)

Free, no sign-up. A GitHub Actions workflow (`.github/workflows/uptime.yml`) probes every live shop from outside, every 10 minutes. It does not touch the servers. It complements, and does not replace, the server-side heartbeat and log alerts (`HEARTBEAT_URL`, `ALERT_*`, Sentry).

## What is checked

`tools/uptime/check.sh <domain>` runs these one after the other (15 s timeout each, slower than 8 s counts as a failure, `UPTIME_MAX_SECONDS` changes that):

| Check        | URL                                 | Passes when                                                                                           |
| ------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| home         | `https://<domain>/`                 | 200                                                                                                   |
| cart-summary | `https://<domain>/api/cart/summary` | 200 (it answers 503 when the backend is down, so it also proves the storefront can reach the backend) |
| api-health   | `https://api.<domain>/health`       | 200                                                                                                   |
| sitemap      | `https://<domain>/sitemap.xml`      | 200                                                                                                   |
| certificate  | the shop's TLS certificate          | ends in 14 days or more (`UPTIME_CERT_DAYS` changes that; issue 29)                                   |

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
   | HTTP(s) | `https://api.<domain>/health`       |                                                                       |
   | HTTP(s) | `https://<domain>/api/cart/summary` | (proves the storefront reaches the backend)                           |
   | HTTP(s) | `https://<domain>/sitemap.xml`      |                                                                       |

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

## Slow pages: edge, tunnel or origin? (issue 1582)

Caddy writes one JSON line per shop request with `status`, `size` and `duration` (seconds spent at the origin, storefront included). Client address, headers and the query string are dropped. Compare it with the time a browser or `curl -w` saw:

```bash
# Requests that took over 2 s at the origin in the last 30 minutes.
docker logs --since 30m <project>-caddy-1 2>&1 | grep '"duration"' \
  | python3 -c 'import sys,json; [print(r["ts"], round(r["duration"],2), r["status"], r["request"]["uri"]) for r in map(json.loads, sys.stdin) if r["duration"] > 2]'
```

- Slow in `curl`, fast in Caddy's log: the time went to Cloudflare or the tunnel. Check `docker logs <project>-cloudflared-1` for connection warnings. The tunnel uses HTTP/2 over TCP (`--protocol http2`), because QUIC (UDP) kept timing out on arvex-prod.
- Slow in Caddy's log too: the storefront or what it waits on (Medusa logs each request's `duration` in ms; `docker stats --no-stream`, `free -m`).
- The host must be the installation's own machine (README "one host per installation"): another project's services on it compete for the same CPU, memory and swap.
