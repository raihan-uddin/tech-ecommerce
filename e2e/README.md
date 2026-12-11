# e2e

Playwright end-to-end tests: `desktop` (1440) and `mobile` (390) projects, trace kept on failure.

```bash
pnpm --filter @technova/e2e exec playwright install chromium   # once
CLIENT=<id> E2E_BASE_URL=http://localhost:3000 pnpm test:e2e
```

Without `E2E_BASE_URL` the tests are skipped (no storefront yet). Not part of `pnpm test`.

Facet specs (`facets.spec.ts`) also need the mock index: start the storefront with `MEILISEARCH_HOST=<mock url>` and any `MEILISEARCH_SEARCH_KEY`, then run with `E2E_MEILI=1`. CI runs the suite twice from one build: without the index (Store API fallback), then `facets`, `card-actions` and `quick-view` with it.

Without the index, `price_min` / `price_max` in the URL are ignored and no price chip shows: the Store API fallback has no price filter (those pages are noindex).

## Every client (issue 818)

The suite runs against a build of any client, and CI runs all of it once per client folder (the `client` matrix of the `e2e` job). `CLIENT` must be the client the storefront was built for: the tests read that client's own files, so that nothing in `e2e/` names a client or repeats its text.

| What a test checks                                                       | Where the expected value comes from (`tests/helpers.ts`)                                           |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| An info page's title, headings, FAQ questions and answers                | `clientPage()`, `clientFaq()`: `clients/<CLIENT>/content/*.md`                                     |
| Whether an info page is indexable, in the sitemaps and has hreflang      | `pageIndexable()`: `status: approved`; a draft or placeholder is noindex                           |
| Hero slides, promo and side banners, "Shop by need", the mega menu promo | `clientHome()`, `inCatalogue()`: `home` in `clients/<CLIENT>/client.json`                          |
| Landing pages such as `/cctv-camera/dahua`                               | `hasFilterPage()`: the mock's `GET /store/filter-pages` (kept in admin, the same for every client) |
| Wording of a shop that does not install (`arvex-wording.spec.ts`)        | `clientInstalls()`; it skips when the client installs, as both do today                            |

A test for something the client does not have (a curated landing page, for example) skips with the reason; the suite never passes by ignoring a difference. A new assertion about a client's words or layout choices should read them the same way.

Locally, build with `CLIENT=<id>` (`next start` needs that same `CLIENT`, and a `REVALIDATE_SECRET` of at least 32 characters), start the mock and the storefront, then:

```bash
CLIENT=arvex E2E_BASE_URL=http://127.0.0.1:3205 E2E_MOCK=1 MEDUSA_BACKEND_URL=http://127.0.0.1:9205 pnpm test:e2e
```

When you run the suite again after restarting the storefront (another client, or the same one), start from an empty `apps/storefront/.next/cache/fetch-cache`. Seen on 12 Dec 2026: after a full run and a restart, a listing still showed the deal price that `flash-deals.spec.ts` had set and cleared, and `card-actions.spec.ts` failed until the folder was emptied. The likely cause is that the spec clears by cache tag and the restarted server no longer knows the tag was cleared; this was not traced further. CI is not affected: each client has its own job.
