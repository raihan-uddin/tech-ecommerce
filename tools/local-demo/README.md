# Local demo (full stack with the real catalogue)

Runs one client's backend, Medusa admin and production storefront on this Mac, so the owner
or a QA pass can click through what is built. Uses its **own database** (`demo_store`),
Redis DB 5 and ports 9200/3200, so it does not touch other local data. Ports 9000 and 3000 are
taken by other projects on this Mac.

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
- **Not included:** product photos (need R2), emails (set up the email connector in admin),
  real stock (the script sets random demo stock).
- **Reset:** `docker exec technova-postgres-1 dropdb -U technova demo_store`, then run setup again.

## Gotchas this script works around
- The production storefront refuses a `SITE_URL` that is not a client domain, and a foreign
  host makes the locale proxy redirect in a loop: leave `SITE_URL` unset locally.
- Start with `next start` (as CI does); `.next/standalone/…/server.js` is for Docker.
- Build `packages/tokens` on its own first and check `dist/tailwind.css`: an incomplete tokens
  build makes the storefront build fail, and Turbopack then caches that failure in `.next`
  (the script moves an old `.next` aside).
- The seed prints the publishable key only when it creates it; the script falls back to the DB.
