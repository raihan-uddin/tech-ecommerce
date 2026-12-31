# Rebuild the search index (`search:reindex`)

Source: `apps/backend/README.md` "Search index", `apps/backend/src/scripts/search-reindex.ts`, `apps/backend/src/jobs/search-reindex.ts`.

Meilisearch holds a copy of the published products for search, category pages and filters. Postgres is the truth; the index can always be rebuilt and is never backed up.

## When
- After a catalogue import or re-import, and after loading the stock count.
- After a restore ([restore.md](restore.md)).
- After a deploy that changes products, attributes, synonyms, the index settings or the indexed document (new fields). The release notes and HANDOFF say so; for example the 13 Dec 2026 search relevance change (category first in `searchableAttributes`, new `quality_rank` field and ranking rule) needs it, and so does the first deploy with Bangla product names in search (issue 1714: new fields `title_bn` and `title_bn_words`, searchable attributes and synonyms; until then a Bangla name is not found; a Bangla query with a number, "4 চ্যানেল DVR", finds what it found before the deploy, because the storefront asks again with the text as typed when the index finds nothing).
- When the shop shows a product that the admin does not, or the other way round.

Since issue 2103 a deploy that changes the **index settings** (searchable fields, synonyms, ranking) needs no step by hand: every five minutes the worker's `search-settings` job compares the index's settings with its own and, when they differ, runs this reindex once (log line `[search] settings changed: <n> indexed, <m> removed`). The shop keeps answering meanwhile as before the update: the documents are rewritten first, 500 at a time, and the new settings are written last; from then on a new field (the SKU) or word is found for every product at once. A rebuild that fails or is stopped halfway (a restart, the next deploy) leaves the old settings, so the next round repeats it. A release that changes only the documents still needs the command below or the night. **How staff see that it is done:** `dc logs medusa-worker | grep "settings changed"` shows the line, and a search for a SKU from a product page ("SKU: …") shows that product first. If the line `[search] the index settings still differ after a rebuild` appears instead (logged once per worker start; the owner gets an alert email, as for `[search] settings rebuild failed`, at most one an hour), run the command below and report it.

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
Tried in the production image in the local stack check (12 Dec 2026, `infra/README.md` §8): `Search: indexed 1162 products, removed 0 stale documents`. If it fails, the nightly job still does the same work at 03:00.

It ends with a log line `Search: indexed <n> products, removed <m> stale documents`.

## Check
- `<n>` is close to the number of published products in the admin.
- Search for a known model number on the shop. Open a category and use a filter.
- Type "cc" in the shop's search: CCTV cameras come first, not cables or stands (relevance after a settings change).

## If it fails
- `dc ps`: is `meilisearch` healthy? `dc logs meilisearch`.
- The backend needs `MEILI_ADMIN_KEY` in the env file (printed once by the first-install deploy; `infra/README.md` §2). Without a host or key the backend skips syncing and logs nothing useful.
- **One or a few products are refused** (issue 2199): the run writes all the others and names the refused ones. By hand the command ends as failed with `Search: <n> products written, <m> not written: ids=…`; for the nightly run and the rebuild after an update the owner gets one alert email with the same numbers and ids (`[jobs] ALERT search: …`, ten ids at most). The reason for each is in the log: `dc logs medusa-worker | grep 'full reindex cannot write'`. The rest of the shop's search is up to date. A refused product keeps its older entry in search, or is missing if it had none. Repair that product and run the command again; until then the alert comes every night. With more than 20 refused products the run gives up instead (`… failed: more than 20 products refused, the first: <reason>`): the trouble is then the search server or the release, not the products.
- Sync errors during normal work are logged by the worker as `[search] gathering stopped: <n> products not indexed, the search server does not answer` (the server; all writes pause, one minute doubling up to an hour) or `[search] a product that cannot be indexed (try <n>): <id>` (a single product; it is tried again on its own, the others are not held back; after about an hour of refusals the owner gets one alert email with its id): `dc logs medusa-worker | grep '\[search\]'`. The products stay marked in Redis and are written when the server answers again, without a reindex; how many wait: `dc exec redis redis-cli scard search:dirty`, refused ones: `dc exec redis redis-cli zcard search:dirty:refused`. Product pages are refreshed meanwhile; only the search and the listings wait.
- The storefront reads the index with the **search-only** key: `MEILI_SEARCH_KEY` in the env file, which Compose hands to the storefront as `MEILISEARCH_SEARCH_KEY`. Never give it the admin key. With that key empty the storefront quietly uses the slower Store API fallback for search and listings: after the first install, check that search requests reach Meilisearch (`dc logs meilisearch`).
