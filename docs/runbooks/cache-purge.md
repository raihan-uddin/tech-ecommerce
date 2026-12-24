# Cache purge: a change does not show on the shop

Use it when staff say a new price, stock state or setting does not show on the shop. Background: ADR 0006 and `infra/README.md` "Cloudflare cache purge".

**Expected:** a price or stock change shows on the product page within 60 s (usually about 5 s). The storefront drops its own cache at once; Cloudflare's copy is purged a few seconds later, and in any case expires after the 60 s Edge TTL. If a page type is in `EDGE_STALE_PAGES`, a page the purge did not reach can be up to about 6 minutes old ("Old copy while refreshing" below).

1. **Wait a minute and reload** with the cache bypassed (a private window). Prices in the cart and checkout are always current, whatever the page shows.
2. **Is the change saved?** Open the product in the admin. If the admin shows the old value, it is not a cache problem.
3. **Did the storefront revalidate?** `dc logs --since 15m medusa-worker medusa-server | grep -E 'revalidate|purge'`. Lines starting `[revalidate]` mean the storefront call failed (check `REVALIDATE_SECRET` is the same for backend and storefront, and that the `storefront` container is healthy). Lines starting `[purge]` mean Cloudflare refused or was unreachable: `403` = wrong token or zone, `429` = rate limit (wait a minute). Each failed purge was already sent twice: 2 s apart, or after a `429` as long as Cloudflare asked for (at most 60 s).
4. **Is the purge configured?** `CF_ZONE_ID` and `CF_PURGE_TOKEN` set in `/srv/<project>/.env`? Without them nothing is purged and pages refresh within the 60 s Edge TTL only. If they are set and the log shows no error, run "Does the purge work?" below: Cloudflare can answer success and remove nothing.
5. **Still stale after 2 minutes:** Cloudflare dashboard → the zone → Caching → Configuration → **Purge Cache → Custom Purge → Hostname** `<DOMAIN>`. Check the catalogue Cache Rule's Edge TTL is 60 s (ADR 0006 §2) and not longer.
6. Write down what you found (issue comment or the launch log).

## CMS pages and guides (issues 519, 530)

Publishing, unpublishing or deleting a guide or an info/policy page in the CMS (`/cms`) refreshes the storefront's own cache (`cms:posts`, `cms:pages`), but **does not purge Cloudflare**. A visitor may see the old page for **up to 60 s** (the Edge TTL). Draft saves and autosaves refresh nothing. If it lasts longer than 2 minutes, purge the hostname (step 5).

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

**Off by default.** Switch it on only after the check above answered `MISS`, and never without `CF_ZONE_ID` and `CF_PURGE_TOKEN`: otherwise a changed price stays on the page for about 6 minutes instead of one. In the env file: `EDGE_STALE_PAGES=home,category`, then `up -d storefront` (also possible: `product`, `brand`, `price-list`; empty = none).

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

**Switch it off:** empty `EDGE_STALE_PAGES=` in the env file, `up -d storefront`, then purge the hostname (step 5).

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

The `_p` count is cached product pages plus old 404s; compare it with the number of products. To drop them without a deploy, recreate the container (a plain `restart` keeps its filesystem): `dc up -d --force-recreate storefront`. Every page is then rendered again on its first visit; `deploy.sh`'s warm-up list can be requested by hand afterwards. Do not delete files inside a running container.
