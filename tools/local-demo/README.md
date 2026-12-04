# Local demo (full stack with the real catalogue)

Runs one client's backend, Medusa admin and production storefront on this Mac, so the owner
or a QA pass can click through what is built. Uses its **own database** (`demo_store`),
Redis DB 5, Meilisearch index `demo_<database>` and ports 9200/3200, so it does not touch other
local data. Ports 9000 and 3000 are taken by other projects on this Mac.

A second demo next to the first one sets all of `DEMO_DB`, `DEMO_REDIS_DB`, `DEMO_BACKEND_PORT`
and `DEMO_STORE_PORT` (for setup, start and stop); its search index follows the database name.

```sh
# 1. A clean checkout of main (a worktree keeps your own checkout untouched)
git worktree add .claude/worktrees/demo origin/main && cd .claude/worktrees/demo

# 2. One-time setup (about 5 min): env, DB, migrate, admin user, seed, catalogue import,
#    demo stock, search index, storefront build
CATALOGUE=/path/to/catalogue_merged.json tools/local-demo/setup.sh

# 3. Start / stop
tools/local-demo/start.sh     # storefront http://localhost:3200, admin http://localhost:9200/app
tools/local-demo/stop.sh
```

- **Catalogue:** `catalogue_merged.json` holds cost prices, so it is git-ignored. Build it with
  `packages/catalogue-import` from the local ERP DB, or copy the newest one from another worktree.
- **Admin login:** `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` from `.env` (Owner role).
- **Another role:** with the demo running, `tools/local-demo/staff-user.sh <email> <role>` (e.g.
  `order_manager`) creates a staff user through the Medusa user command and the role API, and
  prints its password. An unknown role lists the valid ones.
- **Existing env files:** setup warns before it replaces `.env` or `apps/storefront/.env.local`,
  keeps the old file as `<name>.bak-<time>` and asks first (`DEMO_OVERWRITE_ENV=1` answers yes).
  The old `.env` holds the key for the settings saved in that demo's database.
- **Not included:** emails (set up the email connector in admin), real stock (the script sets
  random demo stock), and product photos unless you attach them (next section).
- **Reset:** `docker exec technova-postgres-1 dropdb -U technova demo_store`, then run setup again.

## Product photos without R2

The photos in `data/<client>/web/` (git-ignored, main checkout) can be served from this Mac
instead of R2. `catalogue_merged.json` must point at them (`photo.local`).

```sh
# 1. Resize into data/tmebd/.out/media/ and write media-manifest.json (no upload)
pnpm --filter @technova/catalogue-import run media build --client tmebd

# 2. Serve that folder on :9300 (restart this after a reboot; the log is in .logs/media.log)
(cd data/tmebd/.out/media && nohup python3 -m http.server 9300 --bind 127.0.0.1 \
  > ../../../../tools/local-demo/.logs/media.log 2>&1 &)

# 3. Attach to the products (idempotent; also updates the search index)
CLIENT=tmebd pnpm --filter @technova/backend import:images base=http://localhost:9300
```

The storefront's image optimiser only allows the client's own https domains, so the demo needs a
**local, uncommitted** edit in `apps/storefront/next.config.ts` (`images`), then a rebuild
(`cd apps/storefront && CLIENT=tmebd pnpm build`) and a restart:

```ts
remotePatterns: [/* the existing patterns */, { protocol: "http", hostname: "localhost" }],
dangerouslyAllowLocalIP: true,
```

Never commit that edit: it would let the production optimiser fetch from local addresses.

## Gotchas this script works around

- The production storefront refuses a `SITE_URL` that is not a client domain, and a foreign
  host makes the locale proxy redirect in a loop: leave `SITE_URL` unset locally.
- Start with `next start` (as CI does); `.next/standalone/…/server.js` is for Docker. Next warns
  that `next start` "does not work with output: standalone"; it serves the build fine
  (`start.sh` says so when it finishes).
- Meilisearch is one shared server: without `MEILISEARCH_INDEX` every demo would write the index
  `products` and replace the other demo's documents. Setup writes `demo_<database>` into both
  env files.
- Build `packages/tokens` on its own first and check `dist/tailwind.css`: an incomplete tokens
  build makes the storefront build fail, and Turbopack then caches that failure in `.next`
  (the script moves an old `.next` aside).
- The seed prints the publishable key only when it creates it; the script falls back to the DB.
