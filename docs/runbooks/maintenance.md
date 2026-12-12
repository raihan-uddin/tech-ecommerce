# Maintenance page: close the shop for a short time

Source: `infra/caddy/Caddyfile` (shop block), `infra/caddy/maintenance.html`, `infra/compose.prod.yaml` (`caddy` service).

Use it for planned work that would otherwise show errors to customers: a restore, a long migration, a catalogue re-import on production. A normal deploy does not need it.

## What it does
- The switch is `MAINTENANCE` in `/srv/<project>/.env`. With `MAINTENANCE=on`, Caddy answers every page on the shop host (`DOMAIN`; `www.` redirects to it) itself: status **503**, `Retry-After: 600`, `Cache-Control: no-store`, and a small static page in English and বাংলা. Search engines read 503 as "come back later" and keep the pages they know.
- The page is a file served by Caddy, so it shows even when the storefront container is stopped.
- `api.`, `admin.` and `cms.` are **not** closed: staff keep working in the admin, and payment or courier webhooks still arrive.
- `/admin` and `/api` on the shop host keep answering 404, as always.
- A form sent while the page is on (a POST) gets 405 and is not passed on; nothing is saved.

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

## Notes
- **Production needs the owner's approval** before the shop is closed, like every production change.
- The setting stays as it is across deploys. A deploy while `MAINTENANCE=on` works (the smoke test skips its storefront check), and the shop stays closed until you switch it off.
- Staff cannot see the storefront through the public address while the page is on (there is no bypass). To check the storefront before reopening, ask it directly inside the Docker network:
  ```sh
  dc exec -T caddy wget -S -q -O /dev/null http://storefront:3000/ 2>&1 | head -1
  ```
- Cloudflare does not cache the page (`no-store`). If Cloudflare shows its own error page instead, the tunnel or Caddy is down: [incident.md](incident.md).
- The text is in `infra/caddy/maintenance.html`. It names no shop and loads nothing, on purpose; a change ships with the next release.
- **Unverified on a real host** (none exists yet): tested with the pinned Caddy image locally. Try it once on staging.
