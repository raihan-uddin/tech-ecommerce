# e2e

Playwright end-to-end tests: `desktop` (1440) and `mobile` (390) projects, trace kept on failure.

```bash
pnpm --filter @technova/e2e exec playwright install chromium   # once
E2E_BASE_URL=http://localhost:3000 pnpm test:e2e
```

Without `E2E_BASE_URL` the tests are skipped (no storefront yet). Not part of `pnpm test`.

Facet specs (`facets.spec.ts`) also need the mock index: start the storefront with `MEILISEARCH_HOST=<mock url>` and any `MEILISEARCH_SEARCH_KEY`, then run with `E2E_MEILI=1`. CI runs the suite twice from one build: without the index (Store API fallback), then `facets`, `card-actions` and `quick-view` with it.

Without the index, `price_min` / `price_max` in the URL are ignored and no price chip shows: the Store API fallback has no price filter (those pages are noindex).
