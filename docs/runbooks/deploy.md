# Deploy a release

Source: `infra/README.md` §3, `infra/scripts/deploy.sh`. First install of a new host or installation: `infra/README.md` §1–§2 (not repeated here).

**Before you start**

- The change is merged to `main` and CI is green.
- For production: the owner has approved this version, and it has been checked on staging.
- Expect a few seconds of errors while containers restart. Deploy when the shop is quiet.

## Steps

1. **Tag the release.** Pick the number by the rule in [RELEASE.md § Versions](../RELEASE.md#versions) (new feature or migration → MINOR, fixes only → PATCH). On `main`: `git tag vX.Y.Z && git push origin vX.Y.Z`. The tag starts `.github/workflows/release.yml`, which builds the images and pushes them to GHCR. Wait until it has finished (`gh run watch`); arm64 images are slow.
2. **Staging.** On the host as the deploy user:
   ```sh
   ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-staging vX.Y.Z
   ```
   The script takes the `infra/` folder from the tag, backs up both databases to R2 (`db/predeploy-vX.Y.Z/`), pulls the images, runs the Medusa migrations, starts everything and runs the smoke test. If containers are not healthy or the smoke test fails, it starts the previous release again and exits non-zero.
3. **Check staging by hand:** home page, one category, one product, add to cart, a test order, sign in to the admin. Check `dc ps` shows every service healthy.
4. **Production, after the owner's yes:**
   ```sh
   ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-prod vX.Y.Z
   ```
5. **After the deploy**
   - The last line must read `✔ vX.Y.Z is live on tmebd-prod`. The log is `/srv/tmebd-prod/deploy.log`.
   - Reindex search if the release changed products, attributes or search settings: [search-reindex.md](search-reindex.md).
   - **Launch check:** the storefront container must have `MEILISEARCH_HOST` and `MEILISEARCH_SEARCH_KEY` set (compose sets the host; the key comes from `MEILI_SEARCH_KEY` in the env file). Without them category pages silently use the Store API fallback and the spec facets (Resolution, Audio, price range) do not show. Check: open a camera category on the live shop and confirm the Resolution filter shows.
   - Open the shop and the admin once. If error tracking is on, watch for new errors for 15 minutes.
   - **No internal headers** (Caddy strips them, `infra/caddy/Caddyfile`; no automated test runs Caddy, so this is the check). From any machine, through Cloudflare:
     ```sh
     for u in https://<domain>/ https://<domain>/no-such-page-xyz https://api.<domain>/health; do
       curl -s -o /dev/null -D - "$u" | grep -iE '^(via|x-powered-by|x-middleware-rewrite|x-nextjs-[a-z-]+):' && echo "LEAK on $u"
     done
     ```
     It must print nothing. `cache-control`, `vary`, `etag`, `content-security-policy` and `strict-transport-security` must still be there (`curl -sI https://<domain>/`). Then click through two pages and submit one form on the shop: navigation and forms must work as before (Next's router still gets the `x-nextjs-*` headers it reads on its own `RSC` and `Next-Action` requests).

## If it fails

- The script has already started the previous release again. Read the last lines of `deploy.log` and `dc logs`.
- **Migrations may already have run.** The old code then runs against the new schema. If the shop works, leave it and fix forward. If it does not, see [rollback.md](rollback.md).
- Running the same deploy twice is safe: it only restarts containers whose configuration changed.

## Notes

- An env-file change (a new key, a rotated secret) takes effect with the next deploy of the same version.
- **The CMS (Payload, issue 1303)** runs as the `storefront-cms` service, only with `COMPOSE_PROFILES=storefront,cms` in the env file. Before the first deploy with it: set `PAYLOAD_SECRET` (`openssl rand -hex 32`), `PAYLOAD_OWNER_EMAIL` and the five `PAYLOAD_S3_*` values (the CMS's own R2 bucket and token, `docs/sprints/cms-payload-plan.md` §9). Its migrations run inside `storefront-cms` on the first `/cms` request (after `deploy.sh`'s backup of `payload`). Then the owner opens `https://admin.<domain>/cms` and registers with `PAYLOAD_OWNER_EMAIL` **before** writers are added to the Access policy. A weak secret or a wrong setting keeps `/cms` a 404 and logs `CMS is off: …` in `dc logs storefront-cms`.
- `deploy.sh` itself is the copy in `~/tech-ecommerce` on the host; only the `infra/` folder it deploys comes from the tag. Before each deploy, put the clone on the release tag: `git -C ~/tech-ecommerce fetch -q --tags origin && git -C ~/tech-ecommerce checkout -q vX.Y.Z` (the clone sits on a tag, so `git pull` fails with "You are not currently on a branch"; seen 14 Dec 2026).
- Scripts run in the container take positional arguments: `docker compose exec -T medusa-server medusa exec ./src/scripts/<name>.js apply`. `medusa exec` rejects flags such as `--apply`.
- `deploy.sh` first checks the release's Compose file (`docker compose config`) and stops before touching anything if it is not valid. It also refuses a `DATABASE_URL` without `?sslmode=disable` (the migration would fail with "Knex: Timeout acquiring a connection").
- The steps of a first install, the smoke test and the catalogue load were run on 12 Dec 2026 in the full stack on a laptop (arm64, `infra/README.md` §8), not yet on a host.
- Releases tagged before the fix for #814 carry a Compose file that Docker Compose refuses (`mapping key "STOREFRONT_URL" already defined`). Deploy a tag cut after that fix. CI now checks the file on every pull request.
