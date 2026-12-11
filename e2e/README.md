# e2e

Playwright end-to-end tests: `desktop` (1440) and `mobile` (390) projects, trace kept on failure.

```bash
pnpm --filter @technova/e2e exec playwright install chromium   # once
E2E_BASE_URL=http://localhost:3000 pnpm test:e2e
```

Without `E2E_BASE_URL` the tests are skipped (no storefront yet). Not part of `pnpm test`.

Facet specs (`facets.spec.ts`) also need the mock index: start the storefront with `MEILISEARCH_HOST=<mock url>` and any `MEILISEARCH_SEARCH_KEY`, then run with `E2E_MEILI=1`. CI runs the suite twice from one build: without the index (Store API fallback), then `facets`, `card-actions` and `quick-view` with it.

Without the index, `price_min` / `price_max` in the URL are ignored and no price chip shows: the Store API fallback has no price filter (those pages are noindex).

`arvex-wording.spec.ts` sweeps a shop that does not install (issues 365, 273, 109). It skips when `CLIENT` installs. Since 12 Dec 2026 Arvex installs too, so it skips for both clients today; it is kept for a future supply-only client. CI builds that client after the TMEBD run and executes only this spec on port 3002. The rest of the suite still expects info pages (issue 818) and the installing client's home slides. Locally, build with `CLIENT=arvex` (`next start` needs that same `CLIENT`, and a `REVALIDATE_SECRET` of at least 32 characters), start the mock and the storefront, then:

```bash
CLIENT=arvex E2E_BASE_URL=http://127.0.0.1:3205 E2E_MOCK=1 MEDUSA_BACKEND_URL=http://127.0.0.1:9205 pnpm test:e2e arvex-wording
```
