# Rebuild the search index (`search:reindex`)

Source: `apps/backend/README.md` "Search index", `apps/backend/src/scripts/search-reindex.ts`, `apps/backend/src/jobs/search-reindex.ts`.

Meilisearch holds a copy of the published products for search, category pages and filters. Postgres is the truth; the index can always be rebuilt and is never backed up.

## When
- After a catalogue import or re-import, and after loading the stock count.
- After a restore ([restore.md](restore.md)).
- After a deploy that changes products, attributes, synonyms or the index settings.
- When the shop shows a product that the admin does not, or the other way round.

You do **not** need it for day-to-day edits: a subscriber updates the index when a product, price, category or stock level changes. A full reindex also runs every night at 03:00 Dhaka time (21:00 UTC).

## Run it
It is safe to run at any time and to run twice. It applies the index settings (with the client's synonyms), rebuilds every document and removes stale ones.

Local or any checkout whose `.env` points at the installation:
```sh
CLIENT=tmebd pnpm --filter @technova/backend search:reindex
```

On the host, inside the backend image (helper `dc`: [README.md](README.md)):
```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/search-reindex.js
```
**Unverified:** this follows the way `deploy.sh` runs `medusa db:migrate`; the script path inside the built image has not been tried. If it fails, the nightly job still does the same work at 03:00.

It ends with a log line `Search: indexed <n> products, removed <m> stale documents`.

## Check
- `<n>` is close to the number of published products in the admin.
- Search for a known model number on the shop. Open a category and use a filter.

## If it fails
- `dc ps`: is `meilisearch` healthy? `dc logs meilisearch`.
- The backend needs `MEILI_ADMIN_KEY` in the env file (printed once by the first-install deploy; `infra/README.md` §2). Without a host or key the backend skips syncing and logs nothing useful.
- Sync errors during normal work are logged as `[search] sync failed` by the worker: `dc logs medusa-worker | grep '\[search\]'`.
- The storefront reads the index with the **search-only** key (`MEILI_SEARCH_KEY`). Never give it the admin key.

## Known problem (4 Dec 2026)
`infra/compose.prod.yaml` hands the storefront the search key as `MEILI_SEARCH_KEY`, but the storefront reads `MEILISEARCH_SEARCH_KEY` (`apps/storefront/src/lib/env.ts`). Until one of the two is renamed, the production storefront has no search key and uses the slower Store API fallback for search and listings. Check on staging that search requests reach Meilisearch (`dc logs meilisearch`).
