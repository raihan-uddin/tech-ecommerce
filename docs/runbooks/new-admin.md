# The new admin at panel.<domain> (issue 2308)

Source: issue 2308, epic 374 (Admin R1), `infra/compose.prod.yaml` (service `admin`), `infra/caddy/Caddyfile` (`panel.` block), `infra/scripts/lib.sh` (`smoke_panel`, `admin_stop_off`).

## What it is
- The new staff admin (`apps/admin`, B · Modern) runs as the container `admin` on the same server and installation as the shop, at **`panel.<domain>`** (`panel.arvexit.com` first). Medusa's admin stays at `admin.<domain>/app` and the CMS at `admin.<domain>/cms` during the switch-over (owner, 31 Dec 2026).
- Traffic: Cloudflare → the installation's **tunnel** → Caddy (`panel.` block) → `admin:3100`. No port is opened on the server.
- **`panel.<domain>` is public: there is no Cloudflare Access code step** (owner decision, 31 Dec 2026). Staff open it and see the app's own sign-in (email and password; two-factor optional, except for roles that require it). What protects it:
  - the sign-in itself, and Medusa's staff limits behind it: 10 sign-ins a minute and 40 an hour per address, 10 failures per address in 15 minutes, and the lock per account (issue 288). The app passes the staff member's address (from Cloudflare, through Caddy) to Medusa, so these count each person, not the container;
  - later, before **all** staff switch over (#384): two-factor, **Turnstile** on the sign-in form and the **lockout notice to the owner** (issue 2309, deferred by the owner until after the trial);
  - **strong, unique passwords**: every staff account uses a password of its own (a password manager), never one used anywhere else. Medusa refuses fewer than 12 characters, common passwords and the last 5 (issue 288); two-factor is not required for now (owner, 31 Dec 2026), so the password is the only secret;
  - the Cloudflare rate-limit rule below, at the edge (stock Caddy has no rate limiter);
  - Caddy (`panel.` block): request bodies of at most **1 MiB**, **9 MiB** on `/api/admin/uploads` (413 above); the visitor's own `CF-Connecting-IP`, `X-Forwarded-For` and `X-Forwarded-Proto` are always replaced (`upstream`); `noindex` on every answer and a `robots.txt` that disallows everything;
  - headers: the app's own Content-Security-Policy (`frame-ancestors 'none'`; scripts run only with a per-request nonce made in `src/proxy.ts`, issue 2322, so no page may be cached at Cloudflare or anywhere else); Caddy adds `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and HSTS to every answer, and a deny-all policy to its own answers. The session cookie is host-only on `panel.<domain>`, `HttpOnly` and `Secure` (its exact name and `SameSite` are set by the app, issue 2320);
  - nothing is cached: Caddy sends `Cache-Control: no-store` on every answer of `panel.` except `/_next/static/*` (build files named by their content, which keep Next's immutable caching), over the app's own value (issue 2466). Every page carries its own script nonce, so a kept copy must never be handed out again; `deploy.sh` checks the header on `/login`;
  - port 3100 is never published: the tunnel is the only way in.
- The browser never calls the API: the app asks `medusa-server:9000` from its server with the staff member's token. `ADMIN_CORS` and `AUTH_CORS` do not list `panel.<domain>`, and a request from `panel.<domain>` straight to the API is refused (`apps/backend/integration-tests/http/admin-write-guard.spec.ts`).
- The container gets the env file's `COMPOSE_PROFILES`, **read only** (issue 590): while it names `cms`, the rail shows **Content (CMS)**, a link to Payload at `admin.<domain>/cms` in a new tab, to roles that may see content (`content.view`). Missing or empty means no link. The app reads it on each request, so after the owner changes the profiles a restart of `admin` (or the next deploy) is enough, no new image. Payload asks for its own sign-in.
- It is **off by default**: the service is in the Compose profile `admin`, which only runs when `COMPOSE_PROFILES` in the env file names it. With it off, a deploy changes nothing for the shop.

## Before the first switch-on (owner, Cloudflare dashboard, per client)
Menu names follow Cloudflare's documentation; they are not yet checked in a session in the dashboard. Do these in the client's own Cloudflare account. First Arvex: `panel.arvexit.com`.

1. **Tunnel hostname (also creates the DNS record).** Zero Trust → Networks → Tunnels → this installation's tunnel → **Public hostname** → Add a public hostname: subdomain `panel`, domain `arvexit.com`, type `HTTP`, URL `caddy:8080` (the service then reads `http://caddy:8080`) → Save. No other DNS change. Any other target makes `deploy.sh` stop (`check_tunnel`). Arvex: done on 31 Dec 2026.
2. **Do not add `panel.<domain>` to the Access application** of `admin.<domain>`, and do not make one for it: the owner chose no code step. (On a staging installation every hostname stays behind Access as before.)
3. **Rate limit at the edge.** The Free plan allows one rate-limiting rule per zone, and it can only look at the path. Edit the existing rule `search, api and sign-in` (infra/README.md §5b): the zone → Security rules → that rule → **Edit expression**, and add the panel's sign-in path at the end, so it reads:

   ```
   (http.request.uri.path wildcard "/search") or (http.request.uri.path wildcard "/bn/search") or (http.request.uri.path wildcard "/store/*") or (http.request.uri.path wildcard "/auth/*") or (http.request.uri.path wildcard "/api/session")
   ```

   Keep the rest: characteristics IP, `50` requests per `10 seconds`, Block for `10 seconds` → Save. `/api/session` is the new admin's sign-in (`POST`); the shop does not serve that path (Caddy answers 404 there), so nothing else is affected. On a paid plan a separate, stricter rule is possible: host `panel.<domain>`, path `/api/session`, method `POST`, e.g. 5 per minute per IP. The strict limits stay in Medusa either way.
4. Switch on (below) when the Admin R1 screens are ready **and** the owner gives the go-ahead, for the trial only: the owner plus 1–2 staff. Issue 2309 (two-factor, Turnstile, lockout notice) must be done before **all** staff switch over (issue 384).

The tunnel's own Access validation and the staff sync (issue 1416) are not involved: `panel.` has no Access application.

## Switch on
Needs a release that has the `admin` service (this one or newer); `release.yml` builds `admin-<client>` for every client on each tag. Production needs the owner's go-ahead.

1. In `/srv/<project>/.env`, add `admin` to `COMPOSE_PROFILES`, e.g. `COMPOSE_PROFILES=storefront,cms,admin`. The tunnel hostname `panel` must exist first ("Before the first switch-on", step 1): the links appear with this deploy.
2. Deploy the live version again (or the next one): `~/tech-ecommerce/infra/scripts/deploy.sh /srv/<project> <version>`. The deploy pulls `admin-<client>`, starts it and smoke-tests it; the log shows
   `✔ panel.<domain>/login → 200`, `✔ panel.<domain>/robots.txt disallows everything` and `✔ panel.<domain>/login is sent with Cache-Control: no-store`. If any fails, switch it off at once (see "Switch off"): `admin` is still in `COMPOSE_PROFILES`, so Medusa's admin would show links to a panel that does not work. Only a deploy of a **newer** version goes back to the previous release by itself, and even then `admin` stays in the env file.
3. From outside: `https://panel.<domain>/login` shows the sign-in page; sign in as a staff member; `https://admin.<domain>/app` and `/cms` work as before (still behind Access).
4. Medusa's admin now shows "Open in the new admin" on a product and on Products overview, for every role that can open the new Catalogue. Accounts with two-factor do not see it until issue 2309: they cannot sign in there yet. No link at all while `admin` is not in `COMPOSE_PROFILES`.
5. Start the trial (next section): the owner and one or two staff first.

## The trial (issue 384)
Owner, 31 Dec 2026: the owner and one or two staff use the new admin for about a week, then everyone moves. Everyone else keeps Medusa's admin meanwhile.

**Before day 1 (lead)**
1. The service is switched on and all three smoke checks are green (above). The rate-limit rule includes `/api/session` ("Before the first switch-on", step 3).
2. Choose the people with the owner. **Their names stay out of git and out of the public issue**: keep them in the lead's private notes, with who collects the problems.
3. Each of them has a staff account of their own with the role they need, and a password used nowhere else. An account with two-factor switched on, by its role or by the person, cannot finish the sign-in here: it stays in Medusa's admin. Check this for each of them before day 1, the owner too.
4. Give them the address and staff guide chapter 13 (`docs/staff-guide/13-new-admin.md`). Go through its "Your first day" together.
5. Open one test product together: change its price, its stock and a photo, and see the change on the shop. Then set it to Draft.

**During the week**
- They do their product, price and stock work at `panel.<domain>`; the other jobs are in the chapter's table. When something blocks them, they do the job in Medusa's admin and report it.
- **One issue per problem**, label `area:admin` (plus `type:`, `priority:` and the milestone), linked to #384. Issues are public: no customer data, prices, staff names or screenshots that show them. A security problem goes to the lead directly, never into an issue.
- The lead looks at the new issues every day and fixes blockers first: a job that cannot be done, a wrong price or stock number, or a page that shows something a role may not see. The last one: switch off at once (below).
- Once in the week, the sign-in log and the memory (below).

**Stop early:** switch off (below) and tell the people. No data is lost: everything is in Medusa.

## The check before everyone moves (issue 384)
All of these, then the owner decides. Write the result and the owner's yes on #384, without names.

- [ ] The trial ran for about a week on real work: products, prices and stock were all changed there.
- [ ] No open blocker from the trial; every other problem has an issue.
- [ ] Spot check by the lead: five changes from the trial (price, call for price, stock, photo, new product) are right on the shop and are in the activity log under the right person.
- [ ] Sign-in checks for all staff: two-factor, Turnstile and the lockout notice to the owner (issue 2309).
- [ ] The sign-in log of the week shows nothing odd.
- [ ] Memory measured on the server and `ADMIN_MEM_LIMIT` set to fit ("Memory" below).
- [ ] Every role that will use it was tried once: it sees its own cards, and no cost price without the right.
- [ ] Medusa's product page and Products overview show "Open in the new admin", each screen of the new admin links back, and `ADMIN_CATALOGUE_MODERN=on` is set for the day everyone moves.
- [ ] The staff guide points staff to `panel.<domain>` for these jobs, and it says which jobs stay in Medusa's admin.
- [ ] Medusa's admin stays reachable at `admin.<domain>/app`, for everything else and as the fallback.
- [ ] Every staff member knows the address, the day and where to report a problem.

Do the check for each installation: a yes for one shop is not a yes for another.

## Which admin the product links prefer
`ADMIN_CATALOGUE_MODERN` in `/srv/<project>/.env` (the flag `admin.catalogue.modern`), default `off`; then deploy the live version again.

- `off` (the trial): a product's name in Medusa's Products overview opens Medusa's page, and "Open in the new admin" above the list opens the new one.
- `on` (when everyone moves): the name opens the new admin, and "Open here" under it opens Medusa's page.

It never closes a page of Medusa's admin, and does nothing while the new admin is off.

## Switch off
1. Take `admin` out of `COMPOSE_PROFILES` in the env file.
2. Deploy the live version again: `admin_stop_off` removes the container (`✔ the new admin is switched off`). Nothing else changes. `panel.<domain>` then answers 502 until its tunnel hostname is removed (optional: Zero Trust → Networks → Tunnels → Public hostname → delete `panel`).

At once, without a deploy: **do step 1**, then run the lines below. If `admin` stays in `COMPOSE_PROFILES`, the next deploy starts the new admin again.

```sh
dc rm -sf admin        # dc: docs/runbooks/README.md "The shell helper used below"
dc up -d --no-deps medusa-server   # drops the links to it in Medusa's admin; the admin and API restart (after step 1)
```

## Roll back
- A bad admin image only: switch off (above), or deploy the previous release with the profile still on; it runs that release's admin.
- A release older than this one has no `admin` service: going back to it removes the container (`--remove-orphans`), and `panel.` answers 502.
- No data of its own: the admin keeps nothing on disk (read-only, Next's cache in memory). All data is Medusa's.

## A staff member is locked out
After too many wrong passwords Medusa locks the account (issue 288); the panel and `admin.<domain>/app` share the lock. An **Owner** unlocks it in Medusa's admin: `admin.<domain>/app` → Settings → Roles & staff → the person → **Unlock**. When the owner is the one locked out, on the server as the deploy user:

```sh
~/tech-ecommerce/infra/scripts/clear-staff-lock.sh /srv/<project> <their email>
```

It clears that account's failed sign-in counts and locks, and its "Forgot password" counter. Before unlocking, check the sign-in log (below): many failures from addresses the person does not know mean someone is guessing; then change the password first.

## During the trial: the sign-in log, weekly
Once a week while the trial runs (owner, or the lead with the owner's account): `admin.<domain>/app/settings/sign-in-log` (Settings → Sign-in log; its API is `/admin/sign-in-log`). Look for failed sign-ins on staff accounts from addresses or countries nobody works from, sign-ins at odd hours, and locked accounts. Anything odd: change that account's password, unlock it only after, and tell the lead.

## Logs and checks

```sh
dc ps admin                                   # running and healthy?
dc logs --since 30m admin                     # the app's own lines
docker stats --no-stream "$P-admin-1"         # memory, against ADMIN_MEM_LIMIT
dc exec -T caddy wget -qO- --header "Host: panel.<domain>" http://127.0.0.1:8080/robots.txt
```

Caddy writes no access line for `panel.` (only failed requests, masked as for the other hosts).

## Memory
`mem_limit` is `ADMIN_MEM_LIMIT` (default **384m**), heap `ADMIN_HEAP_MB` (default 256).

- **Measured locally, 31 Dec 2026** (arvex image of this branch, read-only as in Compose, a stand-in Medusa): idle after start 59 MiB; 10 staff sessions at once, each signing in and opening 200 pages and API calls (4,000 requests, twice), peak **131 MiB**, 100 MiB after. The default leaves room for the screens still to come.
- **Still to do:** the same on the server with 10 real staff sessions, once it is switched on (there is no separate staging installation). Write the peak from `docker stats` here and lower or raise the default if needed.
