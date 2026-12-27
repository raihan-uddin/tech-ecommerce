# Cache purge: a change does not show on the shop

Use it when staff say a new price, stock state or setting does not show on the shop. Background: ADR 0006 and `infra/README.md` "Cloudflare cache purge".

**Expected:** a price or stock change shows on the product page within 60 s (usually about 5 s). The storefront drops its own cache at once; Cloudflare's copy is purged a few seconds later, and in any case expires after the 60 s Edge TTL. If a page type is in `EDGE_STALE_PAGES`, a page the purge did not reach can be up to about 6 minutes old ("Old copy while refreshing" below).

1. **Wait a minute and reload** with the cache bypassed (a private window). Prices in the cart and checkout are always current, whatever the page shows.
2. **Is the change saved?** Open the product in the admin. If the admin shows the old value, it is not a cache problem.
3. **Did the storefront revalidate?** `dc logs --since 15m medusa-worker medusa-server | grep -E 'revalidate|purge'`. Lines starting `[revalidate]` mean the storefront call failed (check `REVALIDATE_SECRET` is the same for backend and storefront, and that the `storefront` container is healthy). Lines starting `[purge]` mean Cloudflare refused or was unreachable: `403` = wrong token or zone, `429` = rate limit (wait a minute). Each failed purge was already sent twice: 2 s apart, or after a `429` as long as Cloudflare asked for (at most 60 s). **After a restart** of the `storefront` container only a change sent while it was down is missed: save the product again, or wait 10 minutes.
4. **Is the purge configured?** `CF_ZONE_ID` and `CF_PURGE_TOKEN` set in `/srv/<project>/.env`? Without them nothing is purged and pages refresh within the 60 s Edge TTL only. If they are set and the log shows no error, run "Does the purge work?" below: Cloudflare can answer success and remove nothing.
5. **Still stale after 2 minutes:** Cloudflare dashboard → the zone → Caching → Configuration → **Purge Cache → Custom Purge → Hostname** `<DOMAIN>`. Check the catalogue Cache Rule's Edge TTL is 60 s (ADR 0006 §2) and not longer.
6. **After an outage of the backend** (`dc logs storefront | grep 'backend back'`): pages made meanwhile show the last known prices, and the shop makes them again by itself, but nothing purges Cloudflare. It gives such a copy up after 60 s, or after about 6 minutes for page types in `EDGE_STALE_PAGES`. If that setting is on, purge the hostname (step 5) once the log says `backend back`. A page that took more than about 10 s to make at that moment can stay old for up to 10 minutes.
7. Write down what you found (issue comment or the launch log).

Admin → Settings → System status shows when Cloudflare was last asked and when that last failed ("Page refresh at Cloudflare"). "Works" means Cloudflare accepted the last request, not that it removed the page (step 4).

## CMS pages, guides and menus (issues 519, 530, 586)

Publishing, unpublishing or deleting a guide, an info/policy page or the menus in the CMS (`/cms`) makes the `storefront-cms` container send the shop a signal as soon as the save is in the database. The shop then drops its own cached copy (`cms:posts`, `cms:pages`, `cms:menus`). **Cloudflare is not purged.** Draft saves and autosaves send nothing.

**How long it takes:**

| | A visitor can see the old text for |
|---|---|
| Info and policy pages, menus | up to 60 s (Cloudflare's Edge TTL) |
| Guides and author pages (`/guides`, `/author`) | up to 10 minutes: they are sent with `s-maxage=600` |
| Several saves in a row | up to 20 s more: signals go at most every 20 s, and the last save is always sent |
| Header and footer menus on page types in `EDGE_STALE_PAGES` | up to about 6 minutes ("Old copy while refreshing" below) |
| More than about 20 minutes of publishing without a break | up to 10 minutes: the CMS sends up to 3 signals a minute, but the shop takes 60 an hour and then refuses them for a while |
| The signal fails | up to 10 minutes, when the shop refreshes by itself, plus the time at Cloudflare |

To show it sooner, purge the hostname (step 5) after the shop has the new text.

**The signal fails?** `dc logs --since 15m storefront-cms | grep 'shop signal'`. A failed signal is tried again after 5, 30 and 60 s, then every 2 minutes for 10 minutes; `gave up` means the 10-minute refresh has to do it. No line at all and still the old text: check that `CMS_REVALIDATE_SECRET` is set (empty = no signals).

| Line | Cause |
|---|---|
| `CMS_REVALIDATE_SECRET refused` (also in `dc logs storefront`) | under 32 characters, still the `change-me` example, or the same as `REVALIDATE_SECRET` |
| `answered 401` | the two containers have different secrets: deploy again, so both get the env file's value |
| `answered 404` | Caddy's internal port did not accept it: `caddy/Caddyfile`, site `:8081` |
| `answered 429` | more than 4 signals in a minute or 60 in an hour; it is tried again |
| `answered 502`, `TypeError`, `TimeoutError` | the `storefront` or `caddy` container is down or starting |
| `answered 503` | the shop has no usable secret |

**While the shop does not read the CMS** (`CMS_SHOP_DB_PASSWORD` is empty, or the `cms` profile is off: [deploy.md](deploy.md) "The shop reads the CMS") it shows the info pages and menus that come with the release, whatever is published in the CMS, and the signal changes nothing a visitor can see.

**After a deploy** `deploy.sh` sends the same signal once, for a shop container that was not made new (the same version again, or after a restore of the CMS database).

## Does the purge work? (issue 1098)

The "Shop pages" cache rule must match the methods **`GET` or `PURGE`**: `(http.request.method in {"GET" "PURGE"})` in place of `(http.request.method eq "GET")`, with the rest of the rule unchanged. Cloudflare checks the cache rules for a purge by URL too, with the method `PURGE`. When the rule does not match it, nothing is removed, whatever the API answers ([Cloudflare: purge by single file](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/)).

Check it after every change to the rule. Use a page without a query (GET, not `curl -I`):

```bash
page=https://<DOMAIN>/<category>
ask() { curl -s -o /dev/null -D - "$page" | grep -iE '^(cf-cache-status|age)'; }
ask; ask      # repeat until it says HIT, with an age under 40
```

1. At once: Cloudflare dashboard → the zone → Caching → Configuration → **Purge Cache → Custom Purge → URL**, that same address.
2. Within 15 seconds: `ask`. **`MISS`** = the purge works. `HIT` with an `age` that went on counting = nothing was removed: correct the rule. `EXPIRED` or `REVALIDATED` = the 60 s ran out first: start again.

## Old copy while refreshing (issue 1098)

**Off by default.** Switch it on only after the check above answered `MISS`, and never without `CF_ZONE_ID` and `CF_PURGE_TOKEN`: otherwise a changed price stays on the page for about 6 minutes instead of one. In the env file: `EDGE_STALE_PAGES=home,category`, then deploy the same version again (also possible: `product`, `brand`, `price-list`; empty = none).

On these page types Cloudflare keeps a page 60 s, and for 5 more minutes answers with the old copy at once while it fetches a new one, so the first visitor after a quiet minute does not wait for the server. The shop sends this in `Cloudflare-CDN-Cache-Control`, only for an address without any query (a purge by URL does not reach the copies with `?utm_source=…`; those keep the 60 s); Caddy drops it from `no-store` pages, errors and redirects.

A price on such a page can be about 6 minutes old when the purge did not remove it (step 3, and the check above), or when nothing starts one: a price list that starts or ends by its dates, a change to the filters. A flash deal's start and end do purge. An item added from such a page still goes into the cart at the current price.

**Check that Cloudflare does it** (after switching it on, and after a change to the cache rules). Use a quiet category page and wait between the two requests:

```bash
page=https://<DOMAIN>/<category>
ask() { curl -s -o /dev/null -D - -H 'accept: text/html' -w 'first byte: %{time_starttransfer} s\n' "$page" | grep -iE '^(cf-cache-status|age|cache-control|first byte)'; }
ask; sleep 90; ask; sleep 5; ask
```

- Second answer `cf-cache-status: UPDATING` (or `STALE`) with an `age` over 60 and a first byte like a `HIT` (under 0.1 s), third answer `HIT` with a small `age`: it works.
- Second answer `EXPIRED`, `REVALIDATED` or `MISS`: Cloudflare still waits for the server, or somebody else's visit refreshed the page (`HIT` with an `age` under 60: try again). Check that the "Shop pages" cache rule uses the origin's cache headers and that its "Serve stale content while revalidating" is on, and that **Always Online** is off for the zone (Caching → Configuration): with it on, Cloudflare ignores `stale-while-revalidate`. Nothing is broken meanwhile: pages behave as with 60 s only.
- The browser never sees the header (Cloudflare removes it). To see what the shop sends, ask inside the Docker network.

**Switch it off:** empty `EDGE_STALE_PAGES=` in the env file, deploy the same version again (never recreate the storefront by hand, see "Old 404 entries"), then purge the hostname (step 5).

## Bangla site switched back on, /bn still goes to English (issue 1435)

While the Bangla site is off, `/bn/…` answers a 302 with `Cache-Control: public, max-age=300`, so a browser (or Cloudflare, until the publish purge) may keep sending a visitor to English for **up to 5 minutes** after it is switched back on. Wait 5 minutes or use a private window; if it lasts longer, purge the hostname (step 5).

## Shop icons and the web app manifest (issue 1423)

`/favicon.ico`, `/<locale>/icon`, `/<locale>/apple-icon`, `/brand-icon/*` and `/manifest.webmanifest` follow the published **square mark** (Admin → Settings → Theme & layout). The storefront draws each icon once per mark and answers with `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400` and an ETag. Page links carry `?v=<mark version>`, so browsers fetch the new icon after a publish, and the publish purges the whole shop host at Cloudflare.

**Recommended Cloudflare Cache Rule** (the owner adds it in the dashboard: the zone → Caching → Cache Rules → Create rule):

- **Name:** Shop icons
- **When:** `(http.request.uri.path eq "/favicon.ico") or (http.request.uri.path eq "/manifest.webmanifest") or (http.request.uri.path wildcard "/*/icon") or (http.request.uri.path wildcard "/*/apple-icon") or (starts_with(http.request.uri.path, "/brand-icon/"))`
- **Then:** Eligible for cache. Edge TTL: use the cache-control header from the origin. Cache key: **Query string → Ignore query string**, so a made-up `?v=` cannot fill the cache or reach the server.
- Only with the purge configured (step 4 above: `CF_ZONE_ID`, `CF_PURGE_TOKEN`). Without it, a new mark would show at the edge only after the 1-day edge time, so leave the query string in the cache key until the purge is set up.

**Browser TTL (issue 1447):** in this rule and in "Shop pages", set Browser TTL to **Respect origin**. "Bypass cache" makes Cloudflare append `no-store` to every cached GET (`s-maxage=60, …, no-store`), which contradicts the edge caching. Check with a GET, not `curl -I` (HEAD matches no rule): `curl -s -D - -o /dev/null https://<DOMAIN>/favicon.ico | grep -i cache-control` should end without `no-store`.

**A new mark does not show:** wait a minute and open `/manifest.webmanifest` in a private window: the icon addresses should carry a new `?v=`. If they do and the icon is still the old one, purge the hostname (step 5). Browsers keep the tab icon in their own cache for up to an hour.

## Old 404 entries in the page cache (issue 1482)

Until the fix for issue 1482, every made-up one-segment path (`/wp-admin`, `/no-such-page`) was stored as an ISR page, about 200–270 KB each. Since then only known products are cached, and since issue 1484 only published guide, author and showroom slugs; any other path is rendered per request and leaves nothing on disk. The page cache lives in the `storefront` container's own filesystem (no volume), so **the next deploy starts it empty**: nothing to clean up after the deploy. On 20 Dec the whole `.next/server` folder on arvexit.com was 510 MB and `.next/cache` 30 MB, so this is not urgent.

To measure (read-only), on the server in `/srv/<project>`:

```bash
dc exec -T storefront sh -c 'cd apps/storefront/.next/server/route-cache 2>/dev/null && du -sh . && find . -path "*/_p/*" -name "*.meta" | wc -l'
dc exec -T storefront du -sh apps/storefront/.next/cache/fetch-cache
```

The `_p` count is cached product pages plus old 404s; compare it with the number of products. To drop them before the next release, remove the container (a plain `restart` keeps its filesystem) and **deploy the same version again at once**, because the shop is away until then: `dc rm -sf storefront`, then `deploy.sh /srv/<project> "$(cat /srv/<project>/current-release)"`. Never recreate the storefront by hand with `dc up`: only `deploy.sh` tells it which info pages staff unpublished in the CMS, so their old text would be visible again (issue 1893). Do not delete files inside a running container.
