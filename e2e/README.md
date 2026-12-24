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

## Swapping the build under an open tab (issue 1847)

`old-tab.spec.ts` checks the forms of a tab that is older than the last deploy. In CI the action's id is changed on its way to the server. Its last group swaps two real builds and is skipped unless `E2E_SWAP_CMD` is set: make two builds of one client (the second with a changed source), serve the first, and give a command that swaps the served build with the other one and returns when it answers. `E2E_SWAP_KEY=same` when both were built with the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, else `other`. Run it with `--workers=1`.

## Screenshot baselines (issue 364)

`visual.spec.ts` takes a viewport screenshot of home, a category, a product, the cart and sign-in, on desktop (1440 × 900) and phone (390 × 844, scale 1). It does this for **every palette in `clients/<CLIENT>/theme.json`**: it publishes each palette through the mock and compares the screenshots with `tests/visual-baselines/<platform>/<page>-<palette>-<desktop|mobile>.png`. A token, palette or shell change that moves pixels fails the test. It runs last (the `visual` project) and only with `E2E_VISUAL=1`. CI sets that in the e2e job when the storefront, UI, tokens, client files, the mock or this spec change (the `visual` area in `.github/workflows/ci.yml`). To keep it stable, it waits for web fonts and the images in view, turns on reduced motion (the hero carousel stands still and animations stop), fixes the browser clock, and masks server-rendered relative dates ("Prices updated …").

**The baselines are not in git** (the repo is public). CI keeps them as workflow artifacts:

- **On main:** after every push, the job `visual baselines (<client>)` builds the storefront, runs this spec with `--update-snapshots=all` and uploads `e2e/tests/visual-baselines/linux/` as the artifact `visual-baselines-<client>` (kept 90 days).
- **On a pull request:** the e2e job downloads the newest `visual-baselines-<client>` from main and compares. A PR is checked on its merge with main, so its screenshots and main's baselines are taken from the same code apart from the PR.
- **No baselines** (none recorded yet, or main has not been pushed for 90 days): the screenshots are skipped with a warning annotation. The next push to main records them again.
- Not the Actions cache: this repo's cache is at its 10 GB limit and evicts an entry within the hour.

**After an intended change of look** (or a new palette, page or layout):

1. Add the label `visual-change` to the PR and re-run the e2e jobs. The screenshots are then recorded, not compared, and uploaded as the artifact `visual-screenshots-<client>`.
2. Look at the images in the artifact (the reviewer does too).
3. Once the PR is merged, main records them as the new baselines. Remove the label if the PR changes again.

A local run writes its own `darwin/` (or `win32/`) folder, which git ignores; run it twice to check a change.

```bash
# Locally, against a storefront and mock started as above:
CLIENT=tmebd E2E_VISUAL=1 E2E_MOCK=1 E2E_BASE_URL=http://127.0.0.1:3205 MEDUSA_BACKEND_URL=http://127.0.0.1:9205 \
  REVALIDATE_SECRET=<the storefront's> pnpm --filter @technova/e2e exec playwright test --project visual --no-deps
```
