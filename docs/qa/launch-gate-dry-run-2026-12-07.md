# Launch quality gate — dry run, 7 Dec 2026

**DRY RUN on a local production build, not production hardware.** Issue 102 stays open. Its checkboxes are not ticked. The production-hardware run still has to happen.

Mock-catalogue photos, names and prices are not defects. `/deals` was not measured: PR 1092 (home Flash Deals) is still open, and the route is not in this build. Shopper dark mode is off for both clients (`features.darkMode` is false), so axe ran in light mode only.

## How it was measured

- Production build: `next build`, then `next start` on port 3205. Mock Store API on port 9205. Meilisearch was unset, so listings used the Store API fallback.
- Lighthouse 12, mobile, simulated 4G. Three runs per page. The table is the median (the middle value).
- Pages were opened as `http://tmebd.com:3205` and `http://arvextech.com:3205` with the host mapped to 127.0.0.1, so `is-crawlable` sees a production host. Localhost would send `noindex` and fail SEO on every page.
- Cart and checkout sent the `tn_cart` cookie. An empty checkout redirects to the cart.
- axe-core 4.14 via Playwright, colour contrast on, light mode, 390×844 for the keyboard pass.
- JSON-LD checked offline with `jsonLdProblems` in `apps/storefront/test/jsonld-rules.ts`. Google's Rich Results Test was not used.
- Checkout rows were measured again after the two fixes in this branch. Every other row is the first run.

Thresholds from issue 102: performance ≥ 90, SEO = 100, accessibility ≥ 95, LCP < 2.5 s, CLS < 0.1, INP < 200 ms. TBT is the INP proxy. Best-practices is recorded. It is not one of those gates.

## How many pages pass

12 rows per client (6 pages × English and `/bn`).

| Gate | TMEBD | Arvex |
|---|---:|---:|
| Performance ≥ 90 | 2 / 12 | 4 / 12 |
| SEO = 100 | 5 / 12 | 5 / 12 |
| Accessibility ≥ 95 | 12 / 12 | 12 / 12 |
| LCP < 2.5 s | 0 / 12 | 0 / 12 |
| CLS < 0.1 (median) | 12 / 12 | 12 / 12 |
| TBT < 200 ms | 12 / 12 | 12 / 12 |
| Best-practices ≥ 90 (recorded only) | 0 / 12 | 0 / 12 |

Both client production builds succeeded (`CLIENT=tmebd` and `CLIENT=arvex`).

## Scores

LCP is seconds. TBT is milliseconds.

### TMEBD

| Locale | Page | Perf | A11y | BP | SEO | LCP | CLS | TBT |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| en | home | 89 | 97 | 79 | 100 | 3.61 | 0.000 | 14 |
| en | category | 88 | 97 | 79 | 100 | 3.72 | 0.000 | 34 |
| en | product | 93 | 97 | 79 | 100 | 3.01 | 0.000 | 8 |
| en | search | 89 | 97 | 79 | 66 | 3.62 | 0.000 | 14 |
| en | cart | 89 | 97 | 79 | 66 | 3.46 | 0.000 | 12 |
| en | checkout | 92 | 97 | 79 | 66 | 3.13 | 0.000 | 2 |
| bn | home | 75 | 97 | 79 | 100 | 5.04 | 0.003 | 9 |
| bn | category | 77 | 97 | 79 | 100 | 4.81 | 0.001 | 9 |
| bn | product | 80 | 97 | 79 | 69 | 4.21 | 0.001 | 10 |
| bn | search | 78 | 97 | 79 | 66 | 4.60 | 0.000 | 8 |
| bn | cart | 78 | 97 | 79 | 66 | 4.66 | 0.000 | 7 |
| bn | checkout | 84 | 97 | 79 | 66 | 3.91 | 0.000 | 7 |

### Arvex

| Locale | Page | Perf | A11y | BP | SEO | LCP | CLS | TBT |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| en | home | 90 | 97 | 79 | 100 | 3.53 | 0.000 | 6 |
| en | category | 88 | 97 | 79 | 100 | 3.68 | 0.000 | 6 |
| en | product | 93 | 97 | 79 | 100 | 3.01 | 0.000 | 3 |
| en | search | 90 | 97 | 79 | 66 | 3.53 | 0.000 | 8 |
| en | cart | 89 | 97 | 79 | 66 | 3.53 | 0.000 | 6 |
| en | checkout | 92 | 97 | 79 | 66 | 3.14 | 0.000 | 2 |
| bn | home | 77 | 97 | 79 | 100 | 4.82 | 0.000 | 7 |
| bn | category | 77 | 97 | 79 | 100 | 4.74 | 0.001 | 7 |
| bn | product | 81 | 97 | 79 | 69 | 4.13 | 0.001 | 7 |
| bn | search | 78 | 97 | 79 | 66 | 4.60 | 0.000 | 7 |
| bn | cart | 78 | 97 | 79 | 66 | 4.66 | 0.000 | 7 |
| bn | checkout | 84 | 97 | 79 | 66 | 3.91 | 0.000 | 5 |

## Failures

### LCP over 2.5 s on every page — issue 1098

| Page | Measure | Value | Cause | Fix |
|---|---|---|---|---|
| Home, category, `/bn` home, checkout (both clients) | LCP | 3.1–5.0 s | The LCP element is the consent-banner paragraph (`section.fixed p.flex-1`). About 85–90% of that time is render delay. The banner is omitted from server HTML on purpose: the choice lives in `localStorage` so cached HTML stays identical (ADR 0006). It appears only after hydration. | Not a token or image-size change. Filed. Do not put the banner in the cached HTML. |
| `/bn` pages | LCP (and FCP) | about 1.2–1.5 s slower than English | Inter is the preloaded face and has no Bengali glyphs. Hind Siliguri (about 70 KB for weights 400, 600 and 700) is discovered from CSS when Bangla text is on the page. | Filed with the LCP issue. A preload needs the hashed font URLs or a `next/font` move. |
| Product (both clients) | LCP | 3.01 s English, 4.1–4.2 s `/bn` | On the sampled run the LCP element was the gallery image (already `priority` on the first slide). Most of the time was still render delay. The mock photo file is not the defect. | Filed with the LCP issue. Product-page quantity work is in progress, so this branch does not edit the gallery. |

English performance is 88–93. `/bn` performance is 75–85. TBT is under 20 ms everywhere, so the miss is paint, not main-thread work.

### SEO under 100 where the page is indexable — none

English home, category and product, and `/bn` home and category, score SEO 100.

These misses are the spec, not bugs:

| Page | Measure | Value | Cause | Fix |
|---|---|---|---|---|
| Search, cart, checkout, both locales | SEO `is-crawlable` | 66 (checkout was 58 before this branch) | `docs/technical-seo-spec.md` §1: cart, checkout and search are `noindex`. | None. Checkout also lacked a meta description; that extra audit is fixed in this branch. SEO stays 66 because the page stays `noindex`. |
| `/bn` product | SEO `is-crawlable` | 69 | Untranslated product copy is `noindex` (handoff). | None for this gate. |

### Accessibility — gate met after one checkout fix

Lighthouse accessibility is 97 on every row. The only remaining accessibility audit under 0.9 is `color-contrast` (score 0), and the category still clears 95.

| Page | Measure | Value | Cause | Fix |
|---|---|---|---|---|
| All measured pages | `color-contrast` | ratio about 3.3–4.4 on muted and success text | The closed issue 933 decision: Figma's muted, success and danger colours stay. axe colour-contrast stays off in the e2e suite. This dry run turned it on and records the same pairs (footer and caption `text-fg-muted`, success text such as the checkout "FREE" line, the WhatsApp line). | No recolour in this branch. |
| Arvex checkout, before the fix | `target-size` | accessibility 93 | The help link's box was 20 px tall. Logo option A at the checkout height is wider than a phone row, overlapped that link, and the audit failed both controls. | Fixed in this branch. The logo column can shrink; both header links use `h-11` / `min-h-11`. Remeasured accessibility is 97. TMEBD checkout was already 97 and stayed 97. |

axe-core, contrast on, found only `color-contrast` (serious). Shop pages reported 8 nodes. Checkout reported 1 (the success-coloured "FREE" text). Arvex `/bn` home reported 1 node; the other shop pages reported 8. No missing-name or heading-order violations.

### Best-practices 79 — dry-run limit, not a product defect

| Page | Measure | Value | Cause | Fix |
|---|---|---|---|---|
| Every page | `is-on-https`, `redirects-http` | 79 | The dry run is plain HTTP on a mapped local host. Production is HTTPS at Cloudflare. | Do not add an app redirect to satisfy this run. |

### CLS — median passes

Median CLS is under 0.1 on every row. One cart run in three spiked over 0.1 (TMEBD English 0.106, TMEBD `/bn` 0.103, Arvex `/bn` 0.153). The median of each trio is about 0. `unsized-images` passed. No issue filed for a single-run spike.

## Keyboard

Mobile 390×844, after hydration. Tab through the header, Escape to leave the search overlay, then on to the rest of the page.

| Step | Result |
|---|---|
| Menu | Tab reaches "Menu", Enter opens the dialog, focus stays inside for 12 further Tabs, Escape closes and returns focus to Menu. |
| Search | Focusing the field opens the suggestion panel and sets the rest of the page `inert`. Escape clears `inert`. The next Tab lands on the Search button. This is the designed phone overlay. |
| Category filters | "Filters" is tab stop 11, on screen, with a visible focus ring. |
| Add to cart | The phone sticky "Add to Cart" and "Buy Now" are tab stops 12 and 13 on the product page, with a visible focus ring. |
| Checkout | The first 16 controls, including the header logo, help link, fields and Place Order, show a focus ring on the control or an ancestor. |

No focus trap that Escape cannot leave. No skipped on-screen control in this flow. The logo link's visible text is empty; its accessible name is the image alt. axe did not flag a nameless link.

## Structured data

`jsonLdProblems` reported no problems:

| Page | Types |
|---|---|
| Home | Organization, WebSite |
| Category | BreadcrumbList, ItemList |
| Product | BreadcrumbList, Product (rules require `offers`, so Offer passed) |
| Contact (extra, TMEBD only) | ElectronicsStore, the LocalBusiness subtype the spec puts on the contact page |

Arvex `/contact` is 404 because `clients/arvex/content/` does not exist, so ElectronicsStore is not emitted there. That gap is already issue 818. Home, category and product JSON-LD for Arvex matched TMEBD.

## Fixes in this branch

1. Checkout `generateMetadata` now returns a description in English and বাংলা. The page stays `noindex`. Lighthouse `meta-description` passes. SEO is 66, from `is-crawlable` alone.
2. Checkout header: the logo link can shrink on a narrow row, and the logo and help links are at least the `h-11` / `min-h-11` target. Arvex checkout accessibility went from 93 to 97.

Covered by the checkout shell e2e (desktop and mobile) and the `/bn` checkout e2e.

## Filed instead of fixed

Issue 1098. Mobile LCP, above. Home and the consent banner are outside this branch: home is in PR 1092, and the banner is the ADR 0006 cache rule. Bengali font preload and the product-gallery render delay are the same gate failure, not a one-line label or size fix.
