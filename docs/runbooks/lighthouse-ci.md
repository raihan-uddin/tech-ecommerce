# Lighthouse CI

Issue #265. A GitHub Actions job (`.github/workflows/lighthouse.yml`) runs Lighthouse on seven page templates of one client (TMEBD), two of them also in বাংলা, and checks them against budgets. Config: `.github/lighthouse/lighthouserc.json`. No external service and no secret: the job builds the storefront, starts it with the mock Store API from `e2e/mock`, and keeps the report as a build artifact.

## When it runs

- On `main` every 4 hours (since 24 Dec 2026; before that on every push), when something these pages are built from changed since the last green run. The job summary names the pull requests merged since then: one of them caused a new failure. Pull requests do not run it.
- By hand: Actions tab, Lighthouse, Run workflow. Run it on a pull request branch that changes page weight or layout.
- It is **not a required check**. Look at the next `main` run after merging page changes.

## What it measures

Home, a category (`/cctv-camera/ip-camera`), a product (`/uniview-ipc2101-3mp`), search (`/search?q=camera`), an info page (`/delivery`), a brand page (`/brand/dahua`) and a price list (`/price-list/cctv-camera`) in English, and the home page and the product in বাংলা (`/bn`, `/bn/uniview-ipc2101-3mp`; added 24 Dec 2026, about 2 minutes more per run), plus the home page with home layouts **B (Editorial)** and **C (Deals-first)** (issue 362: each published through the mock's theme hook, C with a live flash deal, same budgets; the job summary lists their scores). Lighthouse mobile with its simulated 4G, median of 3 runs, on Chrome from the runner image. The pages are opened under the client's production name (mapped to 127.0.0.1 inside Chrome only), so the page sees a production host and the SEO checks are real.

## Budgets

| Budget                                                                 | Level     | Pages                                           |
| ---------------------------------------------------------------------- | --------- | ----------------------------------------------- |
| Accessibility score at least 0.95                                      | **error** | all nine                                        |
| CLS at most 0.1                                                        | **error** | all nine                                        |
| Total blocking time at most 200 ms (the lab stand-in for INP < 200 ms) | **error** | all nine                                        |
| SEO score 1.0                                                          | **error** | all but search and the বাংলা product (both `noindex` on purpose: untranslated product copy is not indexed) |
| JS transferred (gzip) at most 270 KB                                   | **error** | all nine (a ceiling just above today)           |
| JS transferred at most 170 KB                                          | warn      | home, category, product, and the বাংলা home and product (the issue's target) |
| LCP at most 2.5 s                                                      | warn      | all nine                                        |
| Performance score at least 0.9                                         | warn      | all nine                                        |

**Google's tag is blocked in these runs** (`blockedUrlPatterns`: googletagmanager.com, google-analytics.com), so the JS budgets measure the shop's own code. Since 14 Dec 2026 (Consent Mode for all) every visitor downloads gtag.js, about 110 to 135 KB gzipped, which would put every page over the 270 KB ceiling. It loads with `lazyOnload` (after the page has loaded, when the browser is idle), so it does not touch LCP or the first tap; it still costs data on phones. Check it on the live shop, not here.

**Why LCP, the score and the 170 KB target only warn:** in this setup (mock API, runner CPU, Lighthouse's simulated throttling) LCP reads 3.1 to 3.5 s on every template, the performance score sits at 0.89 to 0.93, and JS is 210 to 240 KB gzipped. On localhost every script has run before the first frame, so Lighthouse counts them as blocking; over a real network the page paints first (see #1098). Real-throttling runs on the live shop are the number that counts for LCP. When those pass, change the three `warn` rows to `error` in `lighthouserc.json`. INP is checked as TBT because Lighthouse has no INP in a lab run; field INP comes from GA4 (#555).

**Home page tabs (issue 1449):** only the "All" product tab is in the home page. A category tab's cards come from a server action (a `POST` to the page with a `Next-Action` header), one tab per call, sent when a shopper points at, focuses, touches or opens that tab. The action renders from cached rows only, so a call never reaches the backend, but it does cost a render of 10 cards. The storefront host has no rate limit of its own, and Cloudflare's rule (`infra/README.md` §5b) covers `api.<domain>/store/*` only. **If these POSTs are ever abused** (logs or Cloudflare analytics show many per IP), the owner can add a Cloudflare rate-limiting rule for the shop host matching `http.request.method eq "POST" and any(http.request.headers["next-action"][*] ne "")`, per IP, for example 30 requests per 10 seconds. No change now.

## Reading a failure

The job summary lists each failed or warned budget with the page, the limit and the value found. The full HTML and JSON reports are in the `lighthouse-report` artifact (7 days). To run it on your machine: build and start the storefront with the mock API as the workflow does, then `npx @lhci/cli@0.15.1 autorun --config=.github/lighthouse/lighthouserc.json` with `CHROME_PATH` set and the ports edited.

## Changing it

- A new page template: add its URL to `collect.url` and decide its row in the matrix.
- Raising a budget needs a reason in the pull request. Do not raise the JS ceiling to make a build pass.
