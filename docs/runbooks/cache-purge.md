# Cache purge: a change does not show on the shop

Use it when staff say a new price, stock state or setting does not show on the shop. Background: ADR 0006 and `infra/README.md` "Cloudflare cache purge".

**Expected:** a price or stock change shows on the product page within 60 s (usually about 5 s). The storefront drops its own cache at once; Cloudflare's copy is purged a few seconds later, and in any case expires after the 60 s Edge TTL.

1. **Wait a minute and reload** with the cache bypassed (a private window). Prices in the cart and checkout are always current, whatever the page shows.
2. **Is the change saved?** Open the product in the admin. If the admin shows the old value, it is not a cache problem.
3. **Did the storefront revalidate?** `dc logs --since 15m medusa-worker medusa-server | grep -E 'revalidate|purge'`. Lines starting `[revalidate]` mean the storefront call failed (check `REVALIDATE_SECRET` is the same for backend and storefront, and that the `storefront` container is healthy). Lines starting `[purge]` mean Cloudflare refused or was unreachable: `403` = wrong token or zone, `429` = rate limit (wait a minute).
4. **Is the purge configured?** `CF_ZONE_ID` and `CF_PURGE_TOKEN` set in `/srv/<project>/.env`? Without them nothing is purged and pages refresh within the 60 s Edge TTL only.
5. **Still stale after 2 minutes:** Cloudflare dashboard → the zone → Caching → Configuration → **Purge Cache → Custom Purge → Hostname** `<DOMAIN>`. Check the catalogue Cache Rule's Edge TTL is 60 s (ADR 0006 §2) and not longer.
6. Write down what you found (issue comment or the launch log).
