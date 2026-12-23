# Lighthouse, both clients — 24 Dec 2026

Issue 102 (quality gate), with the page list of issue 265. **Lab runs on a production build with the mock Store API, not production hardware.** Issue 102's box "all thresholds met" stays open. The previous run is the dry run of 7 Dec (`launch-gate-dry-run-2026-12-07.md`).

## How it was measured

- `.github/lighthouse/lighthouserc.json` as it is on this branch: nine URLs, Lighthouse mobile, simulated 4G, three runs each, the table shows the median run. Google's tag is blocked, as in CI.
- Production build per client (`CLIENT=tmebd`, then `CLIENT=arvex`), `next start` on port 3205, mock Store API on port 9205, no search index. Pages opened under the client's production host name mapped to 127.0.0.1 inside Chrome.
- **TMEBD on a GitHub runner:** the Lighthouse workflow, started by hand on this branch (run 51434016698). This is the reference: it is the same machine type as the runs on `main`.
- **TMEBD and Arvex on the development machine:** the same config with the ports changed. The machine was busy with other builds the whole time (load average 13 to 30 on 16 cores), so **the timing columns of these two runs (performance score, LCP, FCP, TBT) are not reliable**: home LCP reads 3.52 s here against 3.02 s on the runner for the same build. Accessibility, SEO, best practices, CLS and JS size do not depend on the machine.

Thresholds (issue 102): performance ≥ 90, SEO = 100, accessibility ≥ 95, LCP < 2.5 s, CLS < 0.1, TBT < 200 ms (the lab stand-in for INP).

## Scores

LCP and FCP are seconds, TBT is milliseconds, JS is KB transferred (gzip).

### TMEBD, GitHub runner (reference)

| Page | Perf | A11y | BP | SEO | LCP | FCP | CLS | TBT | JS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 93 | 100 | 79 | 100 | 3.02 | 1.67 | 0.000 | 74 | 233 |
| `/cctv-camera/ip-camera` | 93 | 97 | 79 | 100 | 3.09 | 1.82 | 0.000 | 58 | 259 |
| `/uniview-ipc2101-3mp` | 93 | 97 | 79 | 100 | 3.09 | 1.67 | 0.021 | 76 | 255 |
| `/search?q=camera` | 94 | 97 | 79 | 66 | 3.02 | 1.67 | 0.027 | 39 | 243 |
| `/delivery` | 93 | 100 | 79 | 100 | 3.19 | 1.51 | 0.000 | 29 | 228 |
| `/brand/dahua` (new) | 94 | 100 | 79 | 100 | 2.95 | 1.68 | 0.000 | 32 | 235 |
| `/price-list/cctv-camera` (new) | 94 | 97 | 79 | 100 | 2.94 | 1.67 | 0.005 | 31 | 223 |
| `/bn` (new) | 84 | 100 | 79 | 100 | 4.17 | 2.27 | 0.007 | 58 | 233 |
| `/bn/uniview-ipc2101-3mp` (new) | 84 | 97 | 79 | 69 | 4.18 | 2.12 | 0.001 | 79 | 255 |

The job passed: no error-level budget failed. Home layouts B and C: LCP 3.02 s each, no error.

### TMEBD, development machine (busy)

| Page | Perf | A11y | BP | SEO | LCP | FCP | CLS | TBT | JS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 83 | 100 | 79 | 100 | 3.52 | 1.38 | 0.000 | 332 | 233 |
| `/cctv-camera/ip-camera` | 90 | 97 | 79 | 100 | 3.09 | 1.81 | 0.000 | 184 | 259 |
| `/uniview-ipc2101-3mp` | 90 | 97 | 79 | 100 | 3.42 | 1.67 | 0.000 | 138 | 255 |
| `/search?q=camera` | 91 | 97 | 79 | 66 | 3.01 | 1.66 | 0.000 | 169 | 243 |
| `/delivery` | 93 | 100 | 79 | 100 | 3.21 | 1.51 | 0.011 | 39 | 228 |
| `/brand/dahua` | 90 | 100 | 79 | 100 | 3.51 | 1.66 | 0.000 | 35 | 235 |
| `/price-list/cctv-camera` | 92 | 97 | 79 | 100 | 3.33 | 1.66 | 0.001 | 26 | 223 |
| `/bn` | 87 | 100 | 79 | 100 | 3.76 | 2.11 | 0.000 | 37 | 233 |
| `/bn/uniview-ipc2101-3mp` | 87 | 97 | 79 | 69 | 3.73 | 2.11 | 0.000 | 95 | 255 |

### Arvex, development machine (busy)

| Page | Perf | A11y | BP | SEO | LCP | FCP | CLS | TBT | JS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 76 | 100 | 79 | 100 | 3.57 | 1.69 | 0.000 | 536 | 233 |
| `/cctv-camera/ip-camera` | 89 | 97 | 79 | 100 | 3.66 | 1.66 | 0.000 | 65 | 260 |
| `/uniview-ipc2101-3mp` | 93 | 97 | 79 | 100 | 3.09 | 1.66 | 0.000 | 80 | 255 |
| `/search?q=camera` | 94 | 97 | 79 | 66 | 3.01 | 1.66 | 0.000 | 34 | 244 |
| `/delivery` | 92 | 100 | 79 | 100 | 3.26 | 1.53 | 0.000 | 71 | 228 |
| `/brand/dahua` | 91 | 100 | 79 | 100 | 3.50 | 1.51 | 0.000 | 49 | 235 |
| `/price-list/cctv-camera` | 90 | 97 | 79 | 100 | 3.43 | 1.68 | 0.000 | 81 | 224 |
| `/bn` | 87 | 100 | 79 | 100 | 3.71 | 2.13 | 0.000 | 50 | 233 |
| `/bn/uniview-ipc2101-3mp` | 84 | 97 | 79 | 69 | 3.68 | 1.68 | 0.003 | 251 | 255 |

## Against the thresholds

Counted on the reference run (TMEBD, GitHub runner), nine pages.

| Gate | Result | Against 7 Dec |
|---|---|---|
| Accessibility ≥ 95 | 9 of 9 (97 to 100) | same |
| CLS < 0.1 | 9 of 9 (at most 0.027) | same |
| TBT < 200 ms | 9 of 9 (29 to 79 ms) | same |
| SEO = 100 on indexable pages | 7 of 7 | same |
| Performance ≥ 90 | 7 of 9: every English page 93 or 94; both বাংলা pages 84 | English up from 88–93; বাংলা up from 75–80 |
| LCP < 2.5 s | 0 of 9: English 2.94 to 3.19 s, বাংলা 4.17 and 4.18 s | English down from 3.0–3.7 s; বাংলা down from 4.2–5.0 s |
| JS ≤ 170 KB on home, category, product (warn) | 0 of 3: 233, 259, 255 KB | not measured on 7 Dec; the same as `main` today |

No regression against the last run on `main` (run 51429348627, 23 Dec): script sizes are the same to within 15 bytes, and LCP is within the run-to-run spread.

## Failures and causes

Nothing here had a small, clear fix, so nothing was changed for it in this branch.

| Miss | Where | Cause | Where it is tracked |
|---|---|---|---|
| LCP 2.9 to 3.2 s | every English page (TMEBD on the runner; Arvex was measured on the busy machine only, 3.0 to 3.7 s) | The page's scripts (223 to 259 KB gzipped) are counted as blocking by Lighthouse's simulated throttling: on localhost they have all run before the first frame. Render delay is over half of LCP; the LCP element itself (hero image, first product photo, or the `h1`) is in the HTML and, for images, preloaded. | #1098 |
| LCP 4.2 s, performance 84 | `/bn`, `/bn/{product}` | First paint is 0.5 s later than English (2.1 to 2.3 s against 1.5 to 1.8 s): Bangla needs Hind Siliguri on top of Inter, about 120 KB more font data in five files. The 400 weight is already preloaded; 600 and 700 are found from the CSS. | #1098 |
| JS over 170 KB | home, category, product | The shop's own bundle; the 270 KB ceiling holds. | #265 (the target is a warning) |
| SEO 66 and 69 | search; বাংলা product | `noindex` on purpose (search results; untranslated product copy). Not a gate miss. | — |
| Best practices 79 | every page | Plain HTTP on a mapped local host. Production is HTTPS. Not a gate. | — |
| TBT 332 and 536 ms on home, 251 ms on the বাংলা product | development-machine runs only | The machine, not the page: the three runs of one page ranged from 141 to 1,294 ms (TMEBD home) and 180 to 536 ms (Arvex home) while Lighthouse's own CPU benchmark for those runs ranged from 1,330 to 2,350. The same build on the GitHub runner reads 74 ms. | — |

**Not measured here:** Arvex on a quiet machine or a GitHub runner (the workflow runs one client), checkout and cart (the 7 Dec run has them), and anything on production hardware. The live Arvex numbers of 15 Dec (LCP 3.5 to 4.9 s on real throttling) are in issue 102.

## Images: AVIF (issue 22)

Measured for the optimiser's AVIF switch (`IMAGE_AVIF=on`, off by default; ADR 0006 §5). The Lighthouse runs above were made with AVIF on; only Arvex's home pages have optimised photos on the mock stack (its hero banners), so the TMEBD tables are the same in both modes.

- **Size:** the Arvex hero banners through the optimiser, AVIF against WebP at the same width: 9.5 against 14.3 KB (640 px), 18.0 against 26.3 KB (1080 px), 29.6 against 44.0 KB (1920 px). About a third smaller.
- **Encode time, first request only:** 0.2 to 0.8 s for AVIF against 0.03 to 0.18 s for WebP on those banners. Later requests come from the optimiser's disk cache and the edge.
- **Memory,** sharp with the optimiser's settings (AVIF quality 47, effort 3, two threads) on a 2400 × 1800 JPEG:

| Output | One encode: time, peak memory above idle | Four at once: time, peak memory above idle |
|---|---|---|
| WebP 1080 px | 0.09 s, 25 MB | 0.34 s, 70 MB |
| AVIF 1080 px | 0.43 s, 58 MB | 1.7 s, 235 MB |
| WebP 2048 px | 0.23 s, 26 MB | 0.73 s, 110 MB |
| AVIF 2048 px | 0.99 s, 118 MB | 2.8 s, 440 MB |

Node runs at most four encodes at once, so the worst case is about 440 MB for a few seconds on top of the storefront's normal memory, inside its 1,536 MB container limit. Times are from a busy machine; expect them to be longer on a 2-core server. The optimiser's disk cache is empty after every deploy, so the encodes come in a burst then. That is why the switch is off by default and stays off on a small host.
