# Technical SEO spec (all client stores)

Applies to every white-label store (TMEBD, Arvex, future clients). Built into the platform, so a new client gets it automatically.

## 1. Rendering
- Every indexable page is server-rendered HTML: full text, prices, specs and links, with no client-side-only content.
- Catalogue pages are statically generated and cached at Cloudflare. They are revalidated on demand when price, stock or content changes.
- Cart, checkout, account and search results are `noindex`.

## 2. URLs
| Page | Pattern | Example |
|---|---|---|
| Category | `/{category}` and `/{category}/{sub}` | `/cctv-camera/ip-camera` |
| Product | `/{product-slug}` (model in slug) | `/uniview-ipc3612lb-af28k-dl` |
| Brand | `/brand/{brand}` | `/brand/dahua` |
| Price list | `/price-list/{category}` | `/price-list/cctv-camera` |
| Flash deals | `/deals` (indexable and in the sitemap only while a deal is live; otherwise `noindex, follow`) | `/deals` |
| Comparison | `/compare/{a}-vs-{b}` | `/compare/dahua-hac-t1a21p-vs-uniview-ipc3612lb` |
| Guide / blog | `/guides/{slug}` | `/guides/nvr-vs-xvr` |
| Bangla | `/bn/…` mirror | `/bn/cctv-camera` |

Rules:
- lowercase, hyphens, no IDs or query strings
- one URL per product (no category path in product URLs)
- trailing slash policy fixed
- old URLs get 301 redirects (managed in the admin Redirects screen)
- English has no prefix: `/en/…` answers 308 to the same page without it, query kept, and goes straight to the end of a redirect rule (301)

## 3. Head tags (per page, editable templates in the admin)
- `<title>`, from templates such as:
  - `{Model} Price in Bangladesh | {Store}`
  - `{Category} Price in Bangladesh ({Month Year}) | {Store}`
- Length (issue 1645, `lib/seo-fit.ts`): a title the shop builds itself fits about 60 characters and a description about 160. What does not fit is left out in this order: the shop name, "in Bangladesh", then "Price" (a price list keeps its month; a comparison gives up "which should you buy?", then uses brand and model instead of the full product names). A description gives up its last sentence; a brand page its list of categories. A word or model number is never cut and the page number always stays, so a very long name can still be over. Text that staff wrote (SEO fields and templates) is used as written; only the shop name added after it can go.
- Meta description, `rel=canonical` (self), Open Graph and Twitter tags, and the product image as `og:image`.
- `hreflang` for `en` and `bn`, plus `x-default`.
- Pagination: `?page=2` is self-canonical, not canonical to page 1. Filters handled per §5.

## 4. Structured data (JSON-LD)
| Page | Types |
|---|---|
| Product | `Product` + `Offer`:
  - `price` and `priceCurrency: BDT`
  - `availability`: InStock, OutOfStock, PreOrder or Discontinued, taken from real stock
  - `itemCondition`, `seller`
  - `brand`, `sku`, `mpn`
  - `aggregateRating` and `review` **only from real verified reviews** |
| Category / price list | `ItemList` + `BreadcrumbList` |
| Home | `Organization` (logo, contact, TIN and BIN when entered), `WebSite` |
| About | `Organization` |
| Showroom / contact | `LocalBusiness` (`ElectronicsStore`) with address, geo, opening hours, phone, TIN and BIN when entered |
| Guides | `Article` with author (real staff profile) |

`Organization` is on the home and about pages only, on purpose (issue 1645): Google asks for it on the home page or on one page that describes the business, and says it is not needed on every page. Other pages name the shop where their own type needs it (`seller`, `publisher`). `WebSite` has no `SearchAction`: Google no longer shows the sitelinks search box.

Every template is validated with Google's Rich Results Test before launch and spot-checked in CI.

## 5. Filters and faceted navigation
- Filter combinations are `noindex,follow` by default and are not in the sitemap.
- An admin whitelist makes high-value filter pages indexable, with a clean URL and a unique intro (e.g. `/cctv-camera/dahua-4mp`).
- Sort, view and per-page parameters are always canonical to the unfiltered URL.

## 6. Sitemaps and indexing
- A `sitemap.xml` index with child sitemaps for products, categories, brands, price lists, guides and images, plus a Bangla set.
- `lastmod` comes from the real change date, never the time the sitemap was made: a page's last CMS publish or its "Last updated" line, the newest change of a brand's products, the last price change in a price list's category. A URL without a known date (home, `/brands`, showrooms) has none.
- On publish or price change: an IndexNow ping (Bing, Yandex) and a sitemap refresh. Search Console is connected per client.
- `robots.txt` per client, generated from admin settings, with switches for AI crawlers.

## 7. Content rules
- **Unique copy per store.** TMEBD and Arvex share a catalogue, so descriptions must differ. The admin Copilot drafts store-specific copy and staff approve it. Never copy manufacturer text verbatim.
- Out-of-stock products stay live (200 status) with alternatives. Discontinued products 301 to their successor, or stay live with a link to it.
- Category pages get a short intro at the top, with the long guide and FAQ below the product grid.

## 8. Performance (ranking signal)
- Core Web Vitals targets on mobile 4G: LCP < 2.5 s, INP < 200 ms, CLS < 0.1.
- Images in AVIF/WebP with responsive `srcset`, explicit width and height, and the LCP image preloaded.
- Font subsets for Inter and Hind Siliguri; a JS budget per page.
- Lighthouse CI on every release; the build fails if the SEO or performance score drops below threshold.

## 9. Local SEO
- One Google Business Profile per showroom. Name, address and phone are identical on the site, GBP and directories.
- TMEBD is 583 Anamika Concorde, Shop 243–245; Arvex is Shop 202 in the same building. Keep the two listings separate and distinct.

## 10. Merchant listings
- A Google Merchant Center feed per client (price, availability, GTIN/MPN, image), refreshed whenever price or stock changes in the store admin, for free Shopping listings.

## 11. Measurement
- Google Search Console, Bing Webmaster Tools and GA4 (with Web Vitals) per client.
- Rank tracking for each client's top 30–50 keywords; the monthly report appears in Admin → SEO & growth.
