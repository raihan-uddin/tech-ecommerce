# Maintenance page: close the shop for a short time

Source: `infra/caddy/Caddyfile` (shop block), `infra/caddy/maintenance.html`, `infra/compose.prod.yaml` (`caddy` service).

Use it for planned work that would otherwise show errors to customers: a restore, a long migration, a catalogue re-import on production. A normal deploy does not need it.

## What it does
- The switch is `MAINTENANCE` in `/srv/<project>/.env`. With `MAINTENANCE=on`, Caddy answers every page on the shop host (`DOMAIN`; `www.` redirects to it) itself: status **503**, `Retry-After: 600`, `Cache-Control: no-store`, and a small static page in English and বাংলা. Search engines read 503 as "come back later" and keep the pages they know.
- The page is a file served by Caddy, so it shows even when the storefront container is stopped.
- `api.` and `admin.` (with the CMS at `/cms`) are **not** closed: staff keep working in the admin, and payment or courier webhooks still arrive.
- `/admin` and `/api` on the shop host keep answering 404, as always.
- A form sent while the page is on (POST, PUT, DELETE) gets the same 503 page and is not passed on; nothing is saved.
- Staff can still see the shop: see "Staff bypass" below.

## Switch it on
On the host as the deploy user (helper `dc`: [README.md](README.md)):

```sh
P=tmebd-prod
sed -i 's/^MAINTENANCE=.*/MAINTENANCE=on/' /srv/$P/.env     # or add the line MAINTENANCE=on
dc up -d caddy                                              # restarts Caddy only, about 2 seconds
```

Check it from outside: `curl -sI https://<DOMAIN>/ | head -1` must say `503`. Open the shop in a browser and read the page.

## Switch it off
```sh
sed -i 's/^MAINTENANCE=.*/MAINTENANCE=off/' /srv/$P/.env
dc up -d caddy
curl -sI https://<DOMAIN>/ | head -1                        # 200
```
If a staff bypass was set for this window, clear it in the same step: "After every window" below.

## Staff bypass
Optional. Lets staff browse the real shop while visitors see the page. It is a secret in the env file, checked by Caddy; nothing is committed and an empty value means no bypass.

```sh
# before or while switching maintenance on: a fresh secret for this window
sed -i "s/^MAINTENANCE_BYPASS=.*/MAINTENANCE_BYPASS=$(openssl rand -hex 16)/" /srv/$P/.env
dc up -d caddy
grep ^MAINTENANCE_BYPASS /srv/$P/.env       # the value to hand to staff
```
Staff open `https://<DOMAIN>/_staff/<secret>` once. Caddy sets an 8-hour cookie (`maint_bypass`, HttpOnly, Secure, SameSite=Lax) and redirects to `/`; from then on that browser sees the storefront. Anyone else (no cookie, wrong cookie, wrong path) still gets the 503 page.

Treat the secret like a password: share it in the vault or a private message, never in a ticket. The link carries the secret in the path, so it ends up in places nobody controls: the chat it was pasted in, each browser's history, Cloudflare's logs. That is why a secret lives for one window only.

### After every window: rotate the secret
Do this every time, in the same step that opens the shop again. Never keep a secret for the next window.

```sh
sed -i 's/^MAINTENANCE=.*/MAINTENANCE=off/' /srv/$P/.env
sed -i 's/^MAINTENANCE_BYPASS=.*/MAINTENANCE_BYPASS=/' /srv/$P/.env     # empty = no bypass
dc up -d caddy                              # recreates the caddy container only, about 2 seconds
grep -E '^MAINTENANCE(_BYPASS)?=' /srv/$P/.env                          # off, and empty
curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/                 # 200
```

- The secret is the env variable `MAINTENANCE_BYPASS` in `/srv/<project>/.env`; only the `caddy` container reads it, and only when the container starts. So it takes `dc up -d caddy` (compose sees the changed value and recreates the container). `caddy reload` or `dc restart caddy` keeps the old value.
- Cookies from the old secret stop working at once. The old link then answers like any unknown path.
- To change the secret in the middle of a window (it was posted in the wrong place), run the "fresh secret" lines above again and hand out the new link. Staff with the old cookie see the maintenance page until they open the new link.
- The next window starts with a new `openssl rand -hex 16`, never with an earlier value.

### What the logs keep
- **Caddy's access log** (shop host) writes everything after `/_staff/` as `…`, and drops the query string and all headers. A shared quotation link (`/b/<code>`, `/bn/b/<code>`) is masked the same way, on the same lines: its code is written as `…`. The backend's own request log (`medusa-server`) masks the same paths, a cart's id and every query string (`apps/backend/src/lib/request-log.ts`; the list is `packages/clients/src/private-paths.ts`).
- **Caddy's other lines** are masked the same way since issue 1613: its error line for a request that failed (`http.log.error`, e.g. a 502 while the storefront is down) and reverse_proxy's warnings (`http.handlers.reverse_proxy`). Both used to carry the full path, and the `Referer` of the page that sent the request. They still show the message, host, status and duration.
- Only a link spelled exactly `/_staff/<secret>` is accepted and masked. A spelling with a percent-encoded prefix (`/%5Fstaff/…`) is refused, and is logged as it was sent, like any other path. If a real secret was ever sent that way, rotate it.
- **Logs written before that fix may hold an old secret in clear**: a bypass link that was opened while the storefront answered with an error, or after the window while `MAINTENANCE_BYPASS` was still set. Rotating makes the old value useless, which is the fix. Do not edit log files.
- **How long they are kept:** container logs are Docker `json-file` logs, at most 5 files of 10 MB per container (`infra/compose.prod.yaml`); the oldest is dropped by size, not by age, so on a quiet shop a line can stay for weeks. That log is deleted when the container is recreated: every deploy does that for Caddy (each release mounts its own Caddyfile), and so does `dc up -d caddy` after the env change above. A copy of every line stays for 7 days in `/srv/<project>/container-logs/` (issue 31, [monitoring.md](monitoring.md)), readable by the deploy user only. Nothing ships these logs off the host. To see whether a log still holds a bypass path in clear (prints a count, not the lines): `dc logs --no-log-prefix caddy 2>&1 | grep -c '/_staff/[^…"]'`, and for the copies `zcat -f /srv/<project>/container-logs/caddy.* | grep -c '/_staff/[^…"]'`.
- **cloudflared** does not write request paths at its default log level (`info`) over HTTP/2, which is what compose pins (`--protocol http2`). Over QUIC it logs the full address of a failed request (`Request failed … dest=`), so cloudflared logs from before that pin (issue 1582) can hold a bypass link too; they are deleted with the old container by the deploy that brings the pin. Do not run cloudflared with `--loglevel debug` during a window: debug logs every request with its path and headers.
- **Cloudflare's own logs** (edge) keep the path as sent. Nothing on the host can change that.

Tested with the pinned Caddy image in `apps/storefront/test/maintenance-caddy.test.ts` (503 and headers, the 503 page for a POST, no bypass when the secret is empty, wrong secret or cookie, cookie flags, pass-through with the cookie, an encoded prefix refused, the secret absent from the access, error and proxy lines). The test needs Docker and skips without it.

## Notes
- **Production needs the owner's approval** before the shop is closed, like every production change.
- The setting stays as it is across deploys. A deploy while `MAINTENANCE=on` works (the smoke test skips its storefront check), and the shop stays closed until you switch it off.
- Without the bypass below, staff cannot see the storefront through the public address while the page is on. To check the storefront directly inside the Docker network:
  ```sh
  dc exec -T caddy wget -S -q -O /dev/null http://storefront:3000/ 2>&1 | head -1
  ```
- Cloudflare does not cache the page (`no-store`). If Cloudflare shows its own error page instead, the tunnel or Caddy is down: [incident.md](incident.md).
- The text is in `infra/caddy/maintenance.html`. It names no shop and loads nothing, on purpose; a change ships with the next release.
- **Unverified on a real host** (none exists yet): tested with the pinned Caddy image locally. Try it once on staging.
