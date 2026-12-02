# SEO Plan: White-Label Tech Store Template (Bangladesh)

Research date: **2026-12-01**. Scope: one storefront codebase and design sold to many clients (first two: The Mihan Engineer's, Arvex Technologies). Each client runs on its own domain and sells laptops, PC components, phones, monitors and accessories in Bangladesh. The frontend is not built yet.

Companion doc: [`competitor-analysis.md`](./competitor-analysis.md) (feature inventory). This doc covers SEO only.

**How to read the evidence**
- **Observed:** fetched live on 2026-12-01 (Star Tech), or read from Internet Archive snapshots (Tech Land BD and Ryans, whose Cloudflare blocks non-browser clients). Every snapshot date is given.
- **Google docs:** linked inline. These outrank any third-party claim.
- **Estimate:** my judgement, labelled as such.

---

## 0. TL;DR (the 12 decisions that matter most)

1. **Server-render everything that matters.** That means title, H1, price, stock, spec table, breadcrumbs and JSON-LD. Use Next.js (App Router) with SSR or ISR plus edge caching. Never ship a client-only SPA for catalog pages.
2. **Copied content is the biggest risk for a white-label store.** The same distributor copy will exist on Star Tech, Ryans, Tech Land and on every one of our clients. Google clusters duplicates and shows one, and it will usually pick the big incumbent. The template must have **per-tenant override fields** and must ship **no shared demo content**.
3. **Win where the incumbents are weak:** structured data (all three have gaps or errors), Bangla content (near zero on all three), real reviews and Q&A (all empty in our samples), comparison and buying-guide content, price history, and per-showroom local pages.
4. **Pagination:** give every page a self-referencing canonical. Star Tech canonicalizes page 2+ to page 1 and Tech Land blocks `?page=` in robots.txt. Both go against Google's guidance.
5. **Faceted filters:** make only a curated allow-list of facet landing pages indexable (e.g. `/laptops/gaming`, `/laptops/asus`). Keep all other filter, sort and view parameters out of the crawl.
6. **Merchant listings:** add full Product + Offer markup in BDT, with shipping and returns declared at Organization level (Google added this in Nov 2025). Price must be > 0. Never emit empty `aggregateRating`.
7. **Merchant Center:** Bangladesh is listed as a *beta* target country. Check in each client's account on day 1. If it is not selectable, rely on structured data plus Search Console's shopping features.
8. **IndexNow plus Bing Webmaster Tools from day 1.** IndexNow pings Bing, Yandex and other participating engines; Google does not participate. Bing powers Copilot citations, and Bing Webmaster Tools now has an AI Performance (citations) report.
9. **Do not block the AI search crawlers.** These are OAI-SearchBot, PerplexityBot and Claude-SearchBot. On Cloudflare, AI-crawler blocking has been the **default for new domains since July 2025**, so every new client zone must be checked.
10. **llms.txt is optional and low priority.** Google says no special AI files are needed for AI Overviews or AI Mode. Spend the effort on crawlable HTML and facts instead.
11. **FAQ rich results are gone** (Google stopped showing them on 2026-05-07). Keep visible FAQ sections because AI answers and users value them. FAQPage markup is harmless but gives no SERP feature.
12. **Be realistic about timing (estimate):** indexing in days to weeks; long-tail and model-number queries in 1–3 months; head terms like "laptop price in BD" in 12+ months, if ever. Launch with long-tail content, not head-term ambitions.

---

## 1. Competitor SEO teardown

### 1.1 Evidence base

| Site | What was inspected | Source |
|---|---|---|
| startech.com.bd | robots.txt, sitemap.xml, home, category `/laptop-notebook` (pages 1 and 2, and a filtered+sorted URL), 2 product pages | Live fetch 2026-12-01 |
| ryans.com | robots.txt, sitemap index and child sitemaps, home | Wayback snapshots 2026-05-01 and 2026-11-22 |
| ryans.com | category `/category/laptop-all-laptop` | Wayback snapshot 2026-10-15 |
| ryans.com | product (MSI Katana 15 HX) | Wayback snapshot 2025-08-27 |
| techlandbd.com | robots.txt, sitemap index and child sitemaps | Wayback snapshots 2026-05-04 |
| techlandbd.com | home | Wayback snapshot 2026-09-13 |
| techlandbd.com | category `/shop-laptop-computer` | Wayback snapshot 2025-11-13 |
| techlandbd.com | product (Acer Nitro ED270 X0) | Wayback snapshot 2026-07-15 |

Ryans and Tech Land return a Cloudflare 403 or JS challenge to curl and WebFetch. That is why snapshots were used, and the live sites may have changed since. The blocking is itself a lesson: an aggressive WAF can also block legitimate AI and search fetchers and link-preview bots (see §4.10).

### 1.2 Side-by-side

| Aspect | Star Tech | Ryans | Tech Land BD |
|---|---|---|---|
| Platform | Customized OpenCart, SSR. Cloudflare with `cache-control: no-store`, `cf-cache-status: DYNAMIC` (no HTML edge caching) | Custom (Laravel-like) | OpenCart heritage, now Laravel Livewire |
| Product URL | Root slug: `/msi-katana-15-hx-b14wek-core-i7-qhd-gaming-laptop` | Root slug with long spec name: `/msi-katana-15-hx-b14wek-14th-gen-intel-core-i7-14650hx-gaming-laptop` | Root slug: `/acer-nitro-ed270-x0-27-200hz-curved-gaming-monitor` |
| Category URL | Root slug: `/laptop-notebook`, plus brand×category at root (`/philips-trimmer`) | `/category/laptop-all-laptop`, `/category/power-bank-remax`, `/category/store/ugreen` | Mixed: flat `/acer-nitro-laptop` **and** hierarchical `/accessories/barcode-scanner/honeywell-barcode-scanner` |
| Product title | `{Model} Price in Bangladesh` (no brand suffix) | `{Model} Price in BD` | `{Model} Price in Bangladesh` |
| Category title | `Laptop & Netbook Price in Bangladesh \| Star Tech` | `Laptop price in Bangladesh 2026 \| RYANS` | `Laptop store in Dhaka 2025 \| TechLand BD` (**stale year**; the meta description says "2023") |
| Meta description | Templated, no numbers | **Includes a live price range**: "from Tk 54,500 to Tk 649,000… warranty and EMI options" (best of the three) | Templated, stale year |
| `meta keywords` | Still used (ignored by Google) | n/a | Keyword-stuffed `keywords` inside JSON-LD ("idb bhaban laptop shop"…) |
| Sitemap | **One flat file with 28,501 URLs** (~4.5 MB). No `lastmod`, every priority `.5`, no image sitemap | Index → product (39,830 URLs, 7.8 MB), category (3,328), blog. Has `lastmod` | Index → 4 product files (10k each) with `image:image`, plus category (2,476), manufacturer, information. **All 10,000 product `lastmod` values are identical** (`2026-05-02T00:00`), so the signal is useless |
| robots.txt | Blocks a few parameters (`?product_id=`, `?tracking=`…) and `/product/search?*` | Blocks cart, checkout, payment callbacks (bKash/Nagad/DBBL) and `/search` | **`Disallow: /*?`, including `?page=`**. Pagination is uncrawlable, so deep products are discoverable only through sitemaps |
| Pagination | `?page=n` with rel next/prev, but **page 2+ canonical points to page 1** | `?page=n` up to **171 pages** for laptops; canonical not verified | Blocked by robots |
| Filters | JS checkboxes. Filtered URLs (`?filter_status=7&sort=p.price&order=ASC`) canonical to base | JS filter (`name="filter"`) | `?filter=` and `?filters=` blocked in robots |
| Structured data (product) | **Microdata only**: Product, Offer (BDT, InStock, NewCondition), sku. `brand` typed as `Thing`. **`aggregateRating` emitted with ratingValue 0 and reviewCount 0** (invalid). No GTIN/MPN, shipping, returns or priceValidUntil | Microdata Product + Offer, plus a JSON-LD block whose top type is **`Review`** (a 1-star "good" review). That Offer's `url` points to an `/offers/...` campaign page instead of the product | **Richest**: JSON-LD Product + Offer with `priceValidUntil`, `WarrantyPromise`, `MerchantReturnPolicy`, `OfferShippingDetails`, ~40 `additionalProperty` specs, BreadcrumbList. But `"mpn": null`, `"aggregateRating": null`, `"review": []`, and the return policy claims `ReturnByMail` + `FreeReturn` (check whether that matches reality) |
| Structured data (site) | Home: Organization (founders, foundingDate) | Home: `OnlineStore` + `WebSite` graph; contactPoint `availableLanguage: [bn, en]` | Home: Organization graph with logo and address |
| Breadcrumbs | Microdata BreadcrumbList | Microdata BreadcrumbList | JSON-LD BreadcrumbList |
| hreflang | none | **Broken**: product pages declare `en-BD`, `bn-BD` and `en-US` alternates that all point to the **homepage** | none |
| Bangla content | ~12 visible Bangla characters on a product page; `lang="en"` | Footer only ("ডিজিটাল কমার্স নির্দেশিকা ২০২১") | ৳ symbol only |
| Category copy | ~400-word generic essay at the bottom ("The invention of laptops has made life easier…") | **Real buying guide** on the category page ("How To Choose The Best Laptop", processor tiers, use cases) | Short SEO text ("Best Laptop Shop in Dhaka") |
| Product content | Key features, spec table, description, templated H2 "What is the price of X in Bangladesh?" | Similar, plus Q&A form | Spec table, templated price H2 |
| Reviews / Q&A | "Questions (0)", "Reviews (0)" on both samples | "No questions asked yet." One junk review | `review: []` |
| Pricing display | Cash/online price 185,000৳ (in markup) vs Regular 198,000৳, plus "16,500৳/month 0% EMI up to 12 months" | Price + EMI | Price + discount |
| Security / spam | n/a | n/a | Wayback holds dozens of **internal site-search URLs injected with casino/betting spam** (`/?search=…r777…casino…`). This is a classic search-page spam attack |

### 1.3 What they do badly, and how a new site beats each one

| Weakness observed | How we beat it |
|---|---|
| Page 2+ canonical to page 1 (Star Tech), or pagination blocked entirely (Tech Land) | Self-canonical `?page=n`, crawlable `<a href>` links, and a sitemap with accurate `lastmod` ([Google pagination guide](https://developers.google.com/search/docs/specialty/ecommerce/pagination-and-incremental-page-loading)) |
| Invalid or empty rating markup (0/0, `null`, a top-level `Review`) | Emit `aggregateRating` only when reviewCount ≥ 1, and validate in CI with the Rich Results Test and the Schema.org validator |
| No shipping or returns markup (Star Tech, Ryans) | Declare Organization-level `hasShippingService` and `hasMerchantReturnPolicy`, plus Offer overrides where needed ([Nov 2025 announcement](https://developers.google.com/search/blog/2025/11/more-ways-to-share-shipping)) |
| No GTIN/MPN | Capture MPN (the manufacturer part number, e.g. `90MB1JQ0-M0EAY0`) and the box EAN/UPC as GTIN in the PIM. This is a strong identity signal for Shopping and AI product matching |
| Stale years in titles ("2023" and "2025" in Dec 2026) | Fill the year automatically from the server clock and change it only when content is reviewed. Also show the visible "Price updated: 1 Dec 2026" |
| Generic category essays | Above-the-fold intro of 60–120 words, then a real buying guide, price-range table, FAQ and top picks below the grid (Ryans is moving this way) |
| Empty reviews and Q&A | Post-delivery review requests over SMS and WhatsApp, verified-buyer badges, and seeded Q&A from real customer support questions |
| Almost no Bangla | Bangla guides, category intros, FAQs and store pages; real `/bn/` alternates with correct hreflang |
| Broken hreflang (Ryans) | Emit hreflang only for page pairs that have actually been translated |
| One 4.5 MB flat sitemap, fake `lastmod` | Typed, split sitemaps with true `lastmod` |
| Site-search spam (Tech Land) | `noindex` on search, `Disallow: /search`, never echo the raw query into `<title>`/H1 for indexable pages, rate limit |
| HTML not edge-cached (Star Tech) | ISR or edge cache with a Dhaka PoP, aiming for TTFB < 200 ms |

### 1.4 Patterns worth copying

- The title pattern `{Exact Model} Price in Bangladesh` (or "in BD") matches local query phrasing.
- A price range in the category meta description (Ryans).
- The two-price model: cash/online price vs regular (card/EMI) price, with EMI per month shown under it.
- A visible H2 "What is the price of {model} in Bangladesh?" followed by a direct answer sentence that includes the date. AI engines quote this kind of passage.
- Rich `additionalProperty` spec markup (Tech Land).

---

## 2. White-label risks and how to neutralize them

### 2.1 The risk, precisely

| Risk | Why it matters | Severity |
|---|---|---|
| **Same distributor copy across N client sites plus 3 incumbents** | Google groups duplicate pages and picks one canonical to show ([canonicalization](https://developers.google.com/search/docs/crawling-indexing/canonicalization)). This is not a penalty, but only one page wins the query, usually the most authoritative domain. A new client loses that tie every time. | **High** |
| **Two of our clients competing for the same queries with near-identical pages** | They cannibalize each other, and if one operator controls many look-alike sites it can look like a network | Medium |
| **Shared template boilerplate** (category intros, FAQ answers, "About EMI" text, blog posts shipped as demo content) | Identical text across many domains. Google's spam policies name "creating multiple sites with the intent of hiding the scaled nature of the content" as [scaled content abuse](https://developers.google.com/search/docs/essentials/spam-policies), and also flag [doorway abuse](https://developers.google.com/search/docs/essentials/spam-policies) ("multiple domain names… that funnel users to one page") | Medium–High if demo content ships |
| **Footer "Powered by {vendor}" followed links on every client site** | A sitewide link pattern across many domains is a [link-scheme](https://developers.google.com/search/docs/essentials/spam-policies) footprint. It also passes nothing useful | Low–Medium |
| **Cross-linking between client sites** | Looks like a private link network | Medium (just don't) |
| **Shared IP, CDN or hosting** | Normal on the modern web and not a problem by itself | Low |
| **Staging or demo tenants indexed** (`demo.vendor.com`, `client.vercel.app`) | Creates duplicate copies of every client site that compete with production | **High and easy to avoid** |
| **Shared image files and filenames** (same CDN URLs, same `asus-laptop-01.webp`) | Images are de-duplicated too, and Google Images and Lens attribute them to the first or strongest source | Medium |
| **Shared Search Console, Merchant Center or GBP accounts owned by the vendor** | Ownership disputes, policy suspensions spreading across clients, and no client data portability | Medium (business risk) |

### 2.2 Differentiation system: build it into the template

**Data model: master catalog + tenant override layer**

```
MasterProduct (shared, from distributor feed): mpn, gtin, brand, specs{}, base images
TenantProduct (per client):
  slug?            (optional override)
  title_override?  (rarely)
  intro_md         ← unique 60–150 words, required for "featured" SKUs
  pros[], cons[]   ← unique editorial
  best_for         ← "students", "1080p esports", "video editing"
  local_notes      ← warranty center in BD, official/unofficial status, what's in the box
  own_photos[]     ← original photos (showroom, unboxing)
  faq[]            ← from the client's own support inbox
  price, cash_price, emi_plans, stock_by_showroom
  reviews[], questions[]  (UGC, always per tenant)
```

Rules:
- **Unique required fields gate "featured" status.** A SKU cannot appear in the homepage, category "top picks", ads or the Merchant feed priority until it has `intro_md`, pros and cons, and `best_for`.
- **Spec tables can be shared.** Specs are facts, and identical specs are expected. Uniqueness comes from the text around them.
- **Never ship default copy.** The template seeds category intros and FAQs as **empty with an editor prompt**, not lorem or shared text. If a field is empty, render nothing.
- **Blog and guides are per tenant.** No shared "starter articles". If the vendor offers a content service, write a different article per client (different angle, local data, author).
- **Image pipeline:** re-encode and rename per tenant (`/images/{tenant}/{product-slug}-{n}.avif`), write tenant-specific alt text, and favour original photos. 3–5 original photos of best-sellers (in the showroom, on a desk, the ports) is the single highest-value differentiator for products everyone sells.
- **Per-tenant local proof:** the tenant's own showroom address, warranty process, delivery times by district, bKash/Nagad/card options, EMI bank list, trade license/TIN/DBID numbers (the Digital Commerce Operation Guidelines 2021 require showing licence, VAT, TIN or UBIN on the site; see [Daily Star overview](https://www.thedailystar.net/law-our-rights/news/overview-the-digital-commerce-operation-guidelines-2021-2128871)).

**Positioning per client (avoid overlap):** if two clients target the same market, steer each to a niche through its content and featured categories (for example, Arvex leaning towards workstations, business laptops and networking; Mihan towards gaming PCs and components). This is a business decision, but SEO strongly favours it.

### 2.3 Infrastructure footprint checklist

- [ ] Each tenant: its own domain, own `robots.txt`, own sitemaps, own Organization JSON-LD (no vendor name in `publisher`/`seller`).
- [ ] "Powered by" credit is plain text, or `rel="nofollow"`, or removed.
- [ ] No cross-tenant links, shared "partner stores" widgets, or shared review pools.
- [ ] Staging and preview behind HTTP auth **and** `X-Robots-Tag: noindex`. Production host allow-list; any non-canonical host 301s to the canonical domain.
- [ ] Tenant analytics and tag IDs are separate (GA4, Meta Pixel, GTM).
- [ ] Per-tenant `og:site_name`, favicon, logo, theme. These already exist in Figma.

### 2.4 Per-client account setup (client owns, vendor gets delegated access)

| Account | Owner | Notes |
|---|---|---|
| Google Search Console, **Domain property** (DNS TXT) | Client's Google account | Covers http/https, www/non-www and subdomains. Add vendor as Full user |
| Bing Webmaster Tools | Client | Import from GSC in one click; enable IndexNow |
| Google Merchant Center | Client | Link to GSC and GA4. Business info: BD address, phone, return and shipping policies |
| Google Business Profile | Client, one profile per showroom | See §3.4 |
| GA4 + Google Tag Manager | Client | Server-side tagging optional |
| Meta Business / Commerce Manager | Client | Facebook drives BD discovery; the catalog can reuse the same feed |
| Cloudflare or other CDN | Client or vendor (contract) | AI-crawler settings per zone (see §4.10) |

---

## 3. Fast indexing for a new domain

### 3.1 What "fast" realistically means (estimate)

| Milestone | Typical for a new BD retail domain with good tech SEO | Driver |
|---|---|---|
| Homepage and key categories indexed | 2–10 days after sitemap submission and URL Inspection requests | GSC, internal links |
| Most product URLs indexed | 2–8 weeks (Google: crawling "can take anywhere from several days to several weeks"; [recrawl doc](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)) | Sitemaps, crawl budget earned through links |
| Bing / Copilot indexed | Days with IndexNow | IndexNow |
| Rankings for exact model numbers and "{model} price in bd" with low competition | 3–8 weeks | Unique page plus exact-match title |
| Comparison and guide long tail | 1–3 months | Content quality, links |
| Category head terms ("gaming laptop price in bd") | 6–12+ months; may not reach page 1 against Star Tech and Ryans | Authority (links, brand searches) |
| Maps pack for "computer shop near me" around the showroom | 1–3 months after GBP verification and reviews | Proximity, reviews, categories |

### 3.2 Day-0 and day-1 indexing mechanics

1. **GSC:** verify the Domain property, submit `/sitemap.xml` (the index), and request indexing in URL Inspection for the home page, top categories, the store locator and 5–10 hero products. The manual quota is small, so use it on hubs only.
2. **Bing Webmaster Tools:** import from GSC and submit the sitemap. **IndexNow:** host `/{key}.txt` and POST changed URLs (new product, price change, stock change, deletion) to `https://api.indexnow.org/indexnow`. Bulk POST takes up to 10,000 URLs per request ([IndexNow docs](https://www.indexnow.org/documentation)). Participating engines share submissions with each other. **Google does not use IndexNow**, so Google relies on sitemaps and links.
3. **Accurate `lastmod`** on product sitemaps, set to when price, stock or content actually changed. Google uses `lastmod` only "if it's consistently and verifiably accurate"; it ignores `priority` and `changefreq` ([sitemap doc](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)).
4. **Internal links from the homepage** to every top category and to new arrivals. Use breadcrumbs and "related products" for crawl paths.
5. **Seed links and mentions (week 1–4):**
   - **Brand "where to buy" pages.** BD authorized dealer lists from Asus, MSI, Gigabyte, Lenovo, HP and similar brands, and the distributors' dealer pages. This is the most relevant link a new retailer can get.
   - Bank EMI partner pages (banks list partner merchants for 0% EMI).
   - e-CAB membership directory, BCS (Bangladesh Computer Samity) member listing if eligible.
   - Facebook page and groups (PC builders' groups), YouTube unboxings and builds, Google Maps listings.
   - Local tech press and blogs (launch event, PC build giveaway).
6. **Merchant Center feed** (if BD can be targeted, §3.3). Google's pagination doc explicitly suggests a sitemap or **Merchant Center feed** to help Google find products.

### 3.3 Merchant Center and free listings: Bangladesh status

- Google's help center is inconsistent. The "unsupported country" troubleshooting page lists **Bangladesh as a beta target country** ([answer 12472394](https://support.google.com/merchants/answer/12472394?hl=en-IE)). The main "Supported languages and currencies" table does not show Bangladesh ([answer 160637](https://support.google.com/merchants/answer/160637)), and the separate beta list names other countries ([answer 7101265](https://support.google.com/merchants/answer/7101265)). Bangladesh **is** listed for local inventory ads ([answer 14615117](https://support.google.com/merchants/answer/14615117)).
- **Action:** in each client's Merchant Center, go to Settings → Business info / Shipping & returns, set the country to Bangladesh with currency BDT, and see whether free listings and Shopping ads are offered. Beta countries "may initially only be available to certain retailers".
- **Do it anyway:** even without free listings, a Merchant Center link improves product data quality (price and availability consistency) and powers Search Console's **Shopping tab listings / Merchant listings** reports ([Search Console shopping reports](https://support.google.com/webmasters/answer/12660034)).
- **Feed fields** (from the PIM, per tenant): `id`, `title` (Brand + Model + key spec), `description` (the tenant's unique intro first), `link`, `image_link` plus `additional_image_link`, `price` in BDT, `sale_price` only for genuine sales, `availability`, `brand`, `gtin`, `mpn`, `condition`, `google_product_category`, `product_type` (the store's breadcrumb), `shipping` (Dhaka / outside Dhaka), `product_detail` (specs).
- **Price consistency:** the feed price, landing page price and checkout price must match. Decide which BD price is "the" price (§4.12).

### 3.4 Google Business Profile for showrooms

- Eligibility: you need a real location with in-person contact during stated hours; **one profile per location**; the name must match real-world signage with no keyword additions (no "Arvex Technologies – Best Laptop Shop Dhaka") ([GBP guidelines](https://support.google.com/business/answer/3038177)). Virtual offices are not eligible.
- Primary category: "Computer store". Secondary categories as true: "Laptop store", "Computer accessories store", "Cell phone store", "Computer repair service" (if service is offered).
- Website link goes to **that showroom's page** (`/stores/{slug}`), not the homepage. Add UTM tags (`?utm_source=gbp&utm_medium=organic&utm_campaign={store}`) to measure.
- Products tab: add hero products. Posts: weekly offers. Photos: storefront, interior, signage (helps verification). Q&A: seed from real questions.
- **Reviews:** QR card at the counter and a WhatsApp message after delivery. Reply to every review.
- BD computer markets are clusters (IDB Bhaban / BCS Computer City Agargaon, Multiplan Center Elephant Road, Jamuna Future Park, Chattogram's computer markets). The showroom page should name the market, floor and shop number, landmarks and parking. Those are exactly the "{shop} multiplan" and "laptop shop idb" queries.

### 3.5 Quick-win keyword types (launch content priorities)

| Type | Examples (EN / BN) | Page type | Why it is winnable |
|---|---|---|---|
| Exact model numbers | "b850m-plus wifi", "ed270 x0", "rtx 5060 ventus 2x" | Product | Low competition and exact match; new models launch monthly, so be first to list |
| `{model} price in bd / bangladesh` | "msi katana 15 hx price in bd", "iphone 17 price in bangladesh" | Product (title pattern) | Dominant local phrasing; freshness wins |
| Budget lists | "best laptop under 60000 taka", "৫০ হাজার টাকার মধ্যে ল্যাপটপ", "best gpu under 40k bd" | Buying guide / curated list | Incumbents' category pages answer this poorly |
| `X vs Y` | "rtx 5060 vs rx 9060 xt", "ryzen 5 7600 vs i5 14400f", "macbook air m4 vs …" | Comparison page | Few BD-specific comparisons with BDT prices exist |
| PC builds | "gaming pc build 80k bd", "৮০ হাজার টাকায় গেমিং পিসি", "editing pc build bd 2026" | Shareable build pages plus guide | PC Builder output can be indexable, curated content |
| EMI / payment | "laptop emi bd", "0% emi laptop {bank}", "কিস্তিতে ল্যাপটপ", "bkash payment laptop" | EMI hub page plus per-product EMI table | Every buyer asks this, and BD-specific |
| Official vs unofficial (phones) | "{phone} official price bd", "official vs unofficial phone warranty" | Product attribute plus guide | A big BD-specific concern |
| Warranty / service | "{brand} service center bangladesh", "{brand} laptop warranty bd" | Brand page section | Informational, links to the brand hub |
| Local | "laptop shop multiplan", "computer shop near me", "pc shop chittagong" | Store pages plus GBP | Maps pack is winnable with reviews |
| Bangla informational | "কোন ল্যাপটপ কিনব", "গেমিং পিসি বানাতে কত টাকা লাগে" | Bangla guides | Almost no competition from the big three |

*Search volumes were not measured (no keyword tool data in this session). Validate with Google Keyword Planner (location: Bangladesh), GSC queries after launch, and Google autocomplete in both scripts. Many BD users also type Banglish ("laptop er dam koto").*

---

## 4. Technical requirements for the build

### 4.1 Rendering

| Option | Verdict |
|---|---|
| Client-side SPA (CSR) | **No** for catalog, content and store pages. Google can render JS but it is deferred and fragile, and Bing and AI fetchers often read raw HTML only ([JS SEO basics](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics)). |
| **Next.js App Router: SSR + ISR** | **Yes.** Products use ISR with **on-demand revalidation** when price or stock changes (the webhook from the admin also fires IndexNow and updates sitemap `lastmod`). Categories use SSR or ISR with a short TTL. Guides and blog are static or ISR. |
| Dynamic rendering (bot-only HTML) | No. Google calls it a workaround and not a long-term solution. |

Rules:
- Everything SEO-relevant is in the **initial HTML**: `<title>`, meta description, canonical, robots meta, hreflang, H1, price, availability, spec table, breadcrumbs, JSON-LD, internal links and pagination links.
- `<html lang="en">` or `lang="bn"` per page, and `lang="bn"` on Bangla spans inside English pages.
- Real `<a href>` for every navigational link (mega menu, filters that create indexable pages, pagination, related products). No `onClick` navigation.
- Return proper status codes from the server (404, 410, 301), not a client-rendered "not found".

### 4.2 Core Web Vitals and performance budgets

Google thresholds at p75, mobile and desktop separately ([web.dev/vitals](https://web.dev/articles/vitals)): **LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1** (poor: >4 s, >500 ms, >0.25).

Internal targets, since BD traffic is mostly mid-range Android on mobile data (about 186 M mobile connections and roughly 95 M internet users per [DataReportal](https://datareportal.com/reports/digital-2026-bangladesh)):

| Budget | Target |
|---|---|
| TTFB (Dhaka) | < 200 ms with a cached HTML edge (CDN with a Dhaka PoP) |
| LCP | ≤ 2.0 s on throttled 4G, mid-tier Android |
| INP | ≤ 150 ms. Watch the filter panel, mega menu, PC builder, image gallery, add to cart |
| CLS | ≤ 0.05. Reserve space for images, price, EMI badge, cookie or app banners and chat widget |
| JS on product page | ≤ 170 KB gzip first-load. Lazy-hydrate below-the-fold modules (reviews, Q&A, related) |
| Fonts | Inter + **Hind Siliguri**, subset (Latin and Bengali separately via `unicode-range`), `font-display: swap`, preload only the weight used in the H1. Bangla fonts are large, so subsetting is essential |
| Third parties | Load GTM, Meta Pixel, Messenger/WhatsApp chat and Hotjar after interaction or idle. Never let them block the main thread before LCP |

### 4.3 Images

- AVIF with WebP fallback; responsive `srcset`/`sizes`; explicit `width`/`height`.
- Main product image: `fetchpriority="high"`, **not** lazy-loaded. All others lazy.
- Square 1:1 product shots, at least 1200 px on the long edge for zoom and Merchant. Also supply 4:3 and 16:9 crops for structured data `image` (Google recommends multiple aspect ratios; [merchant listing doc](https://developers.google.com/search/docs/appearance/structured-data/merchant-listing)).
- Descriptive, per-tenant filenames and alt text ("Asus TUF B850M-PLUS WiFi motherboard rear I/O ports"). The gallery uses real `<img>` elements (not CSS backgrounds) so Google Images can index them.
- Image sitemap entries for product galleries (Tech Land does this; [image sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/image-sitemaps)).

### 4.4 URL structure (recommended)

| Page | Pattern | Example |
|---|---|---|
| Category | `/{category}` and `/{category}/{subcategory}` | `/laptops`, `/laptops/gaming-laptops`, `/components/graphics-cards` |
| Curated facet landing (indexable) | `/{category}/{facet-value}` | `/laptops/asus`, `/graphics-cards/rtx-5060`, `/laptops/under-60000` |
| Product | `/p/{brand-model-slug}` (stable; category not in the path so re-categorizing never changes the URL) | `/p/asus-tuf-gaming-b850m-plus-wifi` |
| Brand hub | `/brands/{brand}` | `/brands/msi` |
| Comparison | `/compare/{a}-vs-{b}` (alphabetical order canonical) | `/compare/rtx-5060-vs-rx-9060-xt` |
| Guides | `/guides/{slug}` | `/guides/best-laptop-under-60000-taka` |
| Blog / news | `/blog/{slug}` | `/blog/rtx-5060-launch-price-bd` |
| PC builds | `/pc-builds/{slug}` (curated) and `/b/{id}` (user builds, noindex by default) | `/pc-builds/80k-1080p-gaming-pc` |
| Price lists | `/price-list/{category}` | `/price-list/graphics-cards` |
| Stores | `/stores/{city}-{area}` | `/stores/dhaka-elephant-road-multiplan` |
| Bangla | `/bn/...` mirror for translated pages | `/bn/guides/best-laptop-under-60000-taka` |
| Filters, sort, view | Query params, fixed order, `&` separator | `/laptops?brand=asus,msi&ram=16gb&sort=price_asc&page=2` |

Lowercase, hyphens, no trailing-slash ambiguity (pick one and 301 the other), no session IDs. Product slugs never change once published; if one must, 301 the old slug.

### 4.5 Canonical rules

| URL | Canonical | Indexable |
|---|---|---|
| Product | Self (clean `/p/slug`, query stripped) | Yes |
| Product with `?utm_*`, `?ref=`, `?variant=` | Clean product URL (or the variant URL if variants have their own URLs; see ProductGroup in §4.13) | — |
| Category page 1 | Self, no `?page=1` (301 `?page=1` → base) | Yes |
| Category `?page=n` | **Self** (`?page=n`) | Yes. Unique title "… – Page 2" |
| Filter or sort combination | Not crawled (robots.txt). If reached, `noindex` plus canonical to base | No |
| Curated facet landing | Self | Yes. Unique H1, intro and title |
| Search results | — | `noindex`, robots-disallowed |
| Compare `b-vs-a` | `/compare/a-vs-b` | — |
| Bangla page | Self (the `/bn/` URL), plus hreflang pair | Yes |

### 4.6 Faceted navigation crawl control

Following [Google's faceted navigation guidance](https://developers.google.com/search/docs/crawling-indexing/crawling-managing-faceted-navigation):

1. **Allow-list indexable facets** in the admin (per tenant): brand × category, one key spec (GPU model, CPU family, screen size, RAM), price bands. Each becomes a **path URL** with unique intro text and is linked from the filter panel and category page as a plain `<a>`.
2. **Every other filter combination** is a query param. Block it in robots.txt (below) and generate the links with JS state (`router.replace`) so they are not crawlable anchors.
3. Keep parameter order **consistent** and use `&`. Normalize multi-value (`brand=asus,msi`).
4. **Empty filter results return a 404 status** (Google recommends this) while still showing a helpful UI. Out-of-range `?page=99` also returns 404.
5. Do not use `#fragment` filters if you need shareable URLs. Fragments are ignored for crawling, which is fine for pure UI state.

### 4.7 Pagination

- `?page=n`, self-canonical, unique `<title>` suffix, plain `<a href>` to previous, next, first and a window of numbers.
- "Load more" or infinite scroll on top of real paginated URLs is fine, as long as the paginated links exist in HTML ([Google pagination guide](https://developers.google.com/search/docs/specialty/ecommerce/pagination-and-incremental-page-loading)).
- Sensible page size: 24–40 products. Ryans' 171-page laptop category wastes crawl; a better fix is subcategories and curated facets.
- `rel=next/prev` is optional (Google ignores it; harmless).

### 4.8 Stock, discontinued and deleted products

| State | HTTP | Page behaviour | Markup | Sitemap |
|---|---|---|---|---|
| In stock | 200 | Normal | `InStock` | Yes |
| Out of stock (temporary) | 200 | Keep the page. Show "Out of stock – notify me", ETA if known, **alternatives block** (same spec, similar price) | `OutOfStock` | Yes |
| Pre-order / upcoming | 200 | Release date, notify-me | `PreOrder` with a real price. If no price yet, **omit the Offer**: merchant listings require price > 0 | Yes |
| "Call for price" | 200 | Show "Call for price" | Omit Offer (product snippet only, no merchant listing) | Yes |
| Discontinued, with a direct successor | 301 → successor (if near-identical) **or** 200 with a "Discontinued – see {successor}" banner if the page has reviews and links worth keeping | `Discontinued` if kept | Keep if 200 |
| Discontinued, no successor, no traffic | 410 (or 404) | Helpful 404 template with search and categories | — | Remove |
| Deleted by mistake | Restore. Never mass-redirect to the homepage (Google treats that as a soft 404) | | | |

See [HTTP status codes and Google](https://developers.google.com/search/docs/crawling-indexing/http-network-errors).

### 4.9 Sitemaps

```
/sitemap.xml                       ← index
  /sitemaps/products-1.xml        ← ≤ 50,000 URLs / 50 MB each (we cap at 10k for easier debugging)
  /sitemaps/categories.xml        ← categories + curated facet landings
  /sitemaps/brands.xml
  /sitemaps/content.xml           ← guides, comparisons, price lists, curated PC builds
  /sitemaps/blog.xml
  /sitemaps/stores.xml
  /sitemaps/bn-*.xml              ← Bangla pages (with xhtml:link hreflang alternates)
```

- Product entries include `<image:image>` for gallery images.
- `lastmod` is the real last significant change (price, stock, content). Omit `priority` and `changefreq`.
- Include only canonical, indexable, 200-status URLs.
- Reference the index in robots.txt and submit it in GSC and Bing.

### 4.10 robots.txt and AI crawler policy

Recommended default per tenant (the client can opt out of training bots):

```txt
# Search + AI search/answer engines: allowed
User-agent: *
Allow: /
Disallow: /cart
Disallow: /checkout
Disallow: /account
Disallow: /wishlist
Disallow: /compare?          # ad-hoc compare tray, not curated /compare/a-vs-b pages
Disallow: /search
Disallow: /b/                # user-generated PC builds (curated ones live in /pc-builds/)
Disallow: /api/
Disallow: /*?*sort=
Disallow: /*?*view=
Disallow: /*?*limit=
Disallow: /*?*brand=
Disallow: /*?*price=
Disallow: /*?*ram=
Disallow: /*?*filter
Disallow: /*?*utm_
Disallow: /payment/          # bKash / Nagad / SSLCommerz callbacks
# NOTE: ?page= stays crawlable

Sitemap: https://{tenant-domain}/sitemap.xml
```

Generate the filter `Disallow` lines from the filter config so new facets are covered automatically. Test with GSC's robots.txt report.

**AI crawlers: who is who**

| Bot | Operator | Purpose | Recommendation |
|---|---|---|---|
| Googlebot | Google | Search, **including AI Overviews and AI Mode** | Allow (the only control for AI Overviews; [Google AI features doc](https://developers.google.com/search/docs/appearance/ai-features)) |
| Google-Extended | Google | Gemini training and grounding outside Search; does not affect Search | Client choice; default allow |
| Bingbot | Microsoft | Bing and **Copilot** | Allow |
| OAI-SearchBot | OpenAI | ChatGPT search results; opting out removes you from answers ([OpenAI bots](https://developers.openai.com/api/docs/bots)) | **Allow** |
| ChatGPT-User | OpenAI | User-initiated fetches (robots.txt may not apply) | Allow |
| GPTBot | OpenAI | Model training | Client choice; default allow (brand familiarity) |
| PerplexityBot / Perplexity-User | Perplexity | Search index / user fetches ([Perplexity bots](https://docs.perplexity.ai/guides/bots)) | **Allow** |
| Claude-SearchBot / Claude-User / ClaudeBot | Anthropic | Search / user fetch / training ([Anthropic crawlers](https://support.claude.com/en/articles/8896518)) | Allow the first two; client choice for ClaudeBot |
| CCBot | Common Crawl | Open dataset used by many models | Client choice |

**Cloudflare warning:** since 1 July 2025, Cloudflare **blocks AI crawlers by default on new domains** ([Cloudflare press release](https://cloudflare.com/press-releases/2025/cloudflare-just-changed-how-ai-crawlers-scrape-the-internet-at-large)), and it has since split controls into search, agent and training categories. For every new client zone, explicitly allow the search and answer bots, and check that Bot Fight Mode and WAF rules don't challenge Googlebot, Bingbot, OAI-SearchBot, PerplexityBot or Facebook's link preview fetcher. Ryans and Tech Land challenge non-browser clients; we should not copy that.

### 4.11 llms.txt: actual status

- A community proposal for a Markdown file listing a site's key pages for LLMs.
- **Google:** "you don't need to create new machine readable files, AI text files, or markup to appear in these features" ([AI features doc](https://developers.google.com/search/docs/appearance/ai-features)). John Mueller (June 2025): no AI system currently uses it, and he compared it to the keywords meta tag ([SER](https://www.seroundtable.com/google-ai-llms-txt-39607.html)). Gary Illyes said Google won't crawl it ([SEL](https://searchengineland.com/google-says-normal-seo-works-for-ranking-in-ai-overviews-and-llms-txt-wont-be-used-459422)).
- Lighthouse's experimental agentic-browsing checks treat it as optional ([SEJ](https://www.searchenginejournal.com/googles-llms-txt-guidance-depends-on-which-product-you-ask/575431/)).
- **Decision:** generate a small `/llms.txt` automatically per tenant (cheap: store name, showrooms, policies, top categories, guides). Do not invest beyond that and do not create separate Markdown page copies.

### 4.12 Structured data set (JSON-LD, server-rendered)

**Sitewide (one `@graph` on the home page; Organization referenced by `@id` elsewhere)**

| Type | Key properties | Notes |
|---|---|---|
| `Organization` (or `OnlineStore`, a subtype) | `@id`, name, legalName, url, logo, sameAs (FB, YouTube, Instagram), contactPoint (hotline, `availableLanguage: ["bn","en"]`), address, `vatID`/`taxID` if wanted, **`hasMerchantReturnPolicy`**, **`hasShippingService`** | Google recommends a global return policy under Organization ([merchant listing doc](https://developers.google.com/search/docs/appearance/structured-data/merchant-listing)); shipping via `ShippingService` ([shipping policy doc](https://developers.google.com/search/docs/appearance/structured-data/shipping-policy)). Search Console settings override markup |
| `WebSite` | name, alternateName, url | For **site names** ([doc](https://developers.google.com/search/docs/appearance/site-names)). `SearchAction` no longer gives anything in Google, since the sitelinks search box was removed on 21 Nov 2024 ([blog](https://developers.google.com/search/blog/2024/10/sitelinks-search-box)). Optional and harmless |
| `ComputerStore` / `ElectronicsStore` (LocalBusiness) | One per showroom on `/stores/{slug}`: name, address, geo, telephone, openingHoursSpecification (Friday hours!), image, `parentOrganization` → Organization `@id`, `priceRange` | Must match GBP NAP exactly |

**Product page**

```json
{
  "@context": "https://schema.org",
  "@graph": [{
    "@type": "Product",
    "@id": "https://arvex.example/p/asus-tuf-gaming-b850m-plus-wifi#product",
    "name": "Asus TUF GAMING B850M-PLUS WIFI Motherboard",
    "image": ["…-1x1.avif", "…-4x3.avif", "…-16x9.avif"],
    "description": "Tenant-unique intro text…",
    "sku": "ARV-50361",
    "mpn": "90MB1JQ0-M0EAY0",
    "gtin13": "4711387xxxxxx",
    "brand": { "@type": "Brand", "name": "ASUS" },
    "category": "Components > Motherboards > AMD",
    "additionalProperty": [
      { "@type": "PropertyValue", "name": "Chipset", "value": "AMD B850" },
      { "@type": "PropertyValue", "name": "Form factor", "value": "micro-ATX" }
    ],
    "offers": {
      "@type": "Offer",
      "url": "https://arvex.example/p/asus-tuf-gaming-b850m-plus-wifi",
      "priceCurrency": "BDT",
      "price": 27500,
      "priceValidUntil": "2026-12-31",
      "availability": "https://schema.org/InStock",
      "itemCondition": "https://schema.org/NewCondition",
      "seller": { "@id": "https://arvex.example/#organization" }
    },
    "aggregateRating": { "@type": "AggregateRating", "ratingValue": 4.6, "reviewCount": 12 },
    "review": [ /* up to ~5 recent verified reviews */ ]
  }, {
    "@type": "BreadcrumbList",
    "itemListElement": [ /* Home > Components > Motherboards > AMD Motherboards > product */ ]
  }]
}
```

Rules:
- `price` must be > 0 and match the visible price ([merchant listing doc](https://developers.google.com/search/docs/appearance/structured-data/merchant-listing)). Use an `Offer`, not an `AggregateOffer`, for merchant listings.
- **Which BD price?** Mark up the price any customer can pay online right now. Typically that is the "cash / online payment" price (bKash, Nagad, card full payment). Show the "regular" (EMI/card-installment) price visibly as a separate line, **not** as `StrikethroughPrice`. A strikethrough must be a genuine former selling price. EMI per month is never the `price`.
- A genuine sale: `priceSpecification` with `priceType: StrikethroughPrice` on the old price only.
- `priceValidUntil` is set only when a campaign actually ends. Don't fake far-future dates, and never let it go stale (Tech Land's "2026-07-31" would be stale now if unchanged).
- `aggregateRating` and `review` only when real reviews exist (count ≥ 1) and are visible on the page. Never emit `null` or 0/0.
- Shipping and returns come from Organization level. Add Offer-level `shippingDetails` or `hasMerchantReturnPolicy` only for exceptions (e.g. large monitors, no returns on opened software).
- Warranty can be expressed as `WarrantyPromise` (not used by Google features, but useful to AI) **and** must appear in visible text ("2 years brand warranty via {distributor} service center").
- Variants (phones 8/256 vs 12/512, colours) use **`ProductGroup`** with `hasVariant` / `variesBy` ([product variants doc](https://developers.google.com/search/docs/appearance/structured-data/product-variants)).

**Other templates**

| Page | Types |
|---|---|
| Category / facet landing | `CollectionPage` + `ItemList` (ListItem → product URLs) + `BreadcrumbList`. No Product markup for the grid items |
| Brand hub | `CollectionPage` + `Brand` (about) + `BreadcrumbList` |
| Guide / comparison / blog | `Article` (headline, datePublished, **dateModified**, `author` → `Person` with url, `publisher` → Organization) + `BreadcrumbList`. `ItemList` for "top picks" |
| FAQ sections | Visible accordion. `FAQPage` markup optional: **FAQ rich results stopped showing on 7 May 2026** ([FAQ doc](https://developers.google.com/search/docs/appearance/structured-data/faqpage)) |
| Q&A on product | Visible HTML. `QAPage` is meant for single-question pages, so don't put it on product pages |
| Store pages | `ComputerStore` (LocalBusiness) + `BreadcrumbList` |
| Review markup on Organization or store | **Don't**. Self-serving LocalBusiness/Organization reviews are not eligible ([review snippet doc](https://developers.google.com/search/docs/appearance/structured-data/review-snippet)) |
| PC build page | `ItemList` of component Products (no Offer aggregation) + `Article` if it has editorial text |

CI gate: every template's JSON-LD is validated against the schema in tests, and the Rich Results Test runs on staging URLs before launch.

### 4.13 Bangla / hreflang

- **Phase 1 (launch):** English product pages (people search model names in Latin script), with **Bangla blocks inside them** (a short Bangla summary, Bangla FAQ, warranty and EMI explanation) marked `lang="bn"`. Bangla guides and store pages under `/bn/`.
- **Phase 2:** full `/bn/` mirror for categories and top products, **only where the text is actually translated** (not just UI chrome).
- hreflang: `en-BD` ↔ `bn-BD` plus `x-default` (English), reciprocal, absolute URLs, each page self-referencing ([localized versions doc](https://developers.google.com/search/docs/specialty/international/localized-versions)). Use sitemap-based hreflang to keep HTML small.
- Never emit hreflang that points to the homepage (Ryans' bug).
- Number formatting: on Bangla pages, use Bangla numerals in body text if the client prefers ("৳১,৮৫,০০০"), but structured data always uses Latin digits (`185000`).
- Language switcher: a plain link to the alternate URL, with no auto-redirect by IP or Accept-Language.

### 4.14 404, 410 and redirects

- Custom 404 with search box, top categories and a "did you mean" fuzzy match on product slugs. Return a **real 404 status**.
- Redirect manager in the admin: 301s for slug changes, merged categories and discontinued items to their successors. Prevent chains; log 404s and suggest redirects.
- Canonical host: one of `https://www.` or apex, everything else 301. HSTS on.
- **Migration case:** if a client had an old site (e.g. a Facebook-only shop or an old WooCommerce site), crawl it before launch and map every old URL to a 301 destination. This is often the client's only existing authority.

### 4.15 Other technical items

- Titles: `{Brand} {Model} Price in Bangladesh | {Store}` for products (put the store name last; drop it if the title is too long). Categories: `{Category} Price in Bangladesh {Year} | {Store}` with an automatic year.
- Meta descriptions are generated from data: price range, count, cheapest model, EMI, warranty, delivery ("37 RTX 5060 cards from ৳44,500 to ৳62,000 · 0% EMI · Dhaka delivery in 24h").
- Open Graph and Twitter cards per page with a product image. WhatsApp and Facebook sharing is how BD users pass products around, so test previews.
- Search pages: `noindex`, robots-disallowed, with the query escaped in output (prevents Tech Land-style spam).
- Security: rate-limit search and review endpoints; spam filtering on Q&A and reviews (no links allowed).
- Log-file or CDN analytics for bot hits (Googlebot, Bingbot, OAI-SearchBot, PerplexityBot) per page type.

---

## 5. Page types the design must include

| Page type | Purpose (queries) | Must-have elements |
|---|---|---|
| **Category landing** | "{category} price in bd" | H1, 60–120-word intro **above the grid** (collapsible after 2 lines on mobile), "Price updated {date}", subcategory and facet chips (real links), grid, pagination. Below the grid: price-range table by segment, buying guide (H2s), FAQ accordion, "Top picks" with reasons, brand links |
| **Curated facet landing** (`/laptops/asus`, `/graphics-cards/rtx-5060`) | Brand×category, spec×category | Same as category, with unique intro and FAQ |
| **Product page** (doubles as the "price in Bangladesh" page) | "{model} price in bd" | Breadcrumb, H1 (full model), price block (cash price, regular price, EMI/month, "Price updated {date}"), stock by showroom, key specs, **"Price of {model} in Bangladesh" answer paragraph**, tenant intro, pros/cons, "best for", spec table (HTML `<table>`), what's in the box, warranty (duration, provider, service center), delivery estimate by district, payment icons (bKash, Nagad, cards, COD), reviews, Q&A, compare button, alternatives, accessories, price history |
| **Brand hub** | "{brand} laptop price in bd", "{brand} service center bangladesh" | Brand intro, official distributor or warranty info, category tiles for that brand, best sellers, guides, FAQ |
| **Price list page** (`/price-list/graphics-cards`) | "gpu price list bd 2026" | Sortable HTML table: model, key spec, price, stock, link, plus "Updated {date}". AI engines and users love tables |
| **Comparison page** | "X vs Y" | Side-by-side spec table, BDT prices, benchmark or usage verdict ("Pick X if…"), who should buy which, links to both products, author, date |
| **Buying guide** | "best laptop under 60000 taka" | Short answer first (top 3 picks with prices), criteria, picks with reasons, budget tiers, FAQ, author box, date, Bangla version |
| **PC builder + shareable build pages** | "80k gaming pc build bd" | Builder (noindex user builds). Curated builds as pages: component list table with prices, total, expected performance (games/fps or render times), compatibility notes, wattage, "Build this" CTA, date |
| **Reviews and Q&A** (modules) | Long-tail questions | Per product, verified-buyer label, helpful votes, photo upload, Q&A answered by staff with name |
| **Blog / news** | Launches, "{product} launched in bd price" | Article template with author, date, updated date, related products |
| **Author pages** | E-E-A-T | Photo, real name, role ("PC build technician, 8 yrs at Multiplan"), expertise, articles list, social links |
| **About / trust** | Brand queries, AI entity understanding | Company story, trade license, TIN, DBID, showrooms, team, warranty and returns policy, press |
| **Store locator + per-showroom pages** | "laptop shop elephant road", "computer shop near me" | List and map, then one page per showroom: NAP, map embed, hours (Friday!), photos, directions from landmarks, floor and shop number, phone/WhatsApp, services, staff, reviews, local stock |
| **EMI / payment hub** | "laptop emi bd", "{bank} emi" | Bank table (tenure, 0% conditions, minimum amount), bKash/Nagad info, EMI calculator, FAQ |
| **Policy pages** | Merchant Center requirements | Shipping (Dhaka / outside Dhaka rates and times), returns and refunds, warranty, privacy, terms. All linked in the footer and referenced from Organization markup |

---

## 6. GEO / AI search visibility (AI Overviews, AI Mode, ChatGPT, Perplexity, Copilot)

What is established:
- **Google AI Overviews and AI Mode** use normal Search indexing. There are no extra requirements; Google uses "query fan-out" across subtopics, and it recommends crawlability, internal links, page experience, **important content in text**, structured data that matches visible content, and **up-to-date Merchant Center and Business Profile data** ([Google AI features doc](https://developers.google.com/search/docs/appearance/ai-features)). Their traffic shows in GSC under "Web". AI Mode now supports Bengali among 35+ added languages ([SER](https://www.seroundtable.com/google-ai-mode-expands-40232.html)); verify in-market.
- **ChatGPT search** needs OAI-SearchBot access ([OpenAI](https://developers.openai.com/api/docs/bots)). OpenAI is also extending product feeds for discovery (Agentic Commerce Protocol, merchant program live in the US first; [OpenAI](https://openai.com/index/powering-product-discovery-in-chatgpt/)). Monitor it, but it is not available to BD merchants yet as far as can be confirmed.
- **Perplexity** needs PerplexityBot. **Copilot** is grounded in the Bing index. Bing Webmaster Tools' **AI Performance** report shows Copilot and Bing AI citations ([Bing blog, Feb 2026](https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview)).
- Off-site **brand mentions** correlate most strongly with AI Overview brand visibility in Ahrefs' 75k-brand study (ρ ≈ 0.66, vs ≈ 0.30 for referring domains; correlation, not causation) ([Ahrefs](https://ahrefs.com/blog/ai-overview-brand-correlation/)).

What to build (product and guide pages):
1. **Answer-first passages.** The first sentence under each H2 answers the heading directly with numbers: "The MSI Katana 15 HX B14WEK costs ৳185,000 (cash) at Arvex Technologies as of 1 Dec 2026, with 0% EMI from ৳16,500/month for 12 months."
2. **Facts in HTML text and tables**, never only in images or JS tabs: specs, prices, warranty terms, delivery times, showroom hours.
3. **Unique, verifiable information** that AI cannot get from the distributor copy: local price, stock by showroom, real benchmark numbers from the store's own testing, thermals, "what's in the box", BD warranty process, official vs unofficial status.
4. **Freshness signals:** visible "Price updated" and "Last reviewed" dates, plus `dateModified`. AI answers on "price in BD" prefer current data.
5. **Comparison and "best for" framing** that matches fan-out sub-queries ("for students", "for editing", "under 60k").
6. **Entity consistency:** the same store name, address, phone and hotline across the site, GBP, Facebook, Bing Places, and e-CAB/BCS directories. `sameAs` links in Organization.
7. **Earn mentions:** YouTube reviews, Facebook group participation, local tech press, brand "where to buy" pages, Reddit r/bangladesh / PC-building threads (genuine, not spam).
8. **Bangla content.** AI answers to Bangla questions need Bangla sources, and today the big three supply almost none.
9. **Don't block** the search/answer bots at the CDN (see §4.10). Check logs monthly to confirm they get 200s.

Measurement: GSC (AI Overviews/AI Mode are folded into Web), Bing AI Performance, GA4 referrals from `chatgpt.com`, `perplexity.ai` and `copilot.microsoft.com`, plus manual prompt tracking (a fixed list of about 30 BD prompts checked monthly in ChatGPT, Perplexity, Gemini and Google AI Mode).

---

## 7. Launch checklist and KPIs

### 7.1 Pre-launch (template level, once)

- [ ] SSR/ISR for all catalog and content routes; tested by viewing source with JS disabled.
- [ ] JSON-LD components (Organization, WebSite, Product/Offer, ProductGroup, BreadcrumbList, ItemList, Article, ComputerStore) with schema tests in CI.
- [ ] Canonical, robots meta, hreflang and pagination logic per §4.5–4.7, with unit tests.
- [ ] Sitemap generator (typed, split, true `lastmod`, images, hreflang).
- [ ] IndexNow hook on product create, update and delete.
- [ ] robots.txt generator from filter config; AI-bot policy toggle per tenant.
- [ ] Redirect manager, 404 logging, 410 support.
- [ ] Per-tenant override fields; "featured" gate on unique content; no shared demo content.
- [ ] CWV budgets in CI (Lighthouse CI on product, category and home); RUM via the `web-vitals` library to GA4.
- [ ] Staging and preview noindex plus auth.

### 7.2 Pre-launch (per client)

- [ ] Domain decided (prefer a short brand `.com.bd` or `.com`; no keyword-stuffed EMDs). HTTPS, canonical host.
- [ ] GSC Domain property, Bing WMT, GA4, GTM, Merchant Center (check BD eligibility), GBP per showroom started (verification can take weeks; start early).
- [ ] Cloudflare/CDN: AI search bots allowed, WAF not challenging verified bots.
- [ ] Policy pages: shipping, returns, warranty, privacy, terms; trade license/TIN/DBID shown.
- [ ] Organization data: logo, sameAs, hotline, showrooms.
- [ ] Unique intros for **top 100 SKUs** and **top 20 categories**; 5 guides; 5 comparisons; 3 curated PC builds; store pages.
- [ ] Original photos for the top 30 SKUs.
- [ ] Old site URL map and 301s (if any).
- [ ] Crawl staging with Screaming Frog or Sitebulb: no 4xx/5xx in internal links, no missing titles or H1s, canonicals correct, JSON-LD valid.

### 7.3 Launch day

- [ ] Remove staging noindex from production only. Check `X-Robots-Tag` headers.
- [ ] Submit sitemap index to GSC and Bing; IndexNow bulk-submit all URLs.
- [ ] URL Inspection → Request indexing for home, top categories, store pages and 5–10 hero products.
- [ ] Rich Results Test on 1 product, 1 category, 1 guide, 1 store page.
- [ ] Check robots.txt in GSC; fetch as Googlebot via URL Inspection "Live test" and confirm the rendered HTML contains price and JSON-LD.
- [ ] Share on Facebook and WhatsApp and check OG previews.

### 7.4 First 30 days

- [ ] Daily: GSC Page indexing ("Crawled – currently not indexed" and "Discovered – not indexed" trends), Merchant listings report errors.
- [ ] Get GBP verified, upload photos, gather the first 20 reviews per showroom.
- [ ] Outreach to brand "where to buy" / authorized dealer pages, bank EMI partner pages, e-CAB/BCS listings.
- [ ] Publish 2 guides or comparisons per week (EN + BN); list new launches within 24h of the distributor announcement.
- [ ] Review request flow live (SMS/WhatsApp after delivery).
- [ ] Field CWV check (CrUX needs traffic; use RUM meanwhile).

### 7.5 Days 31–60

- [ ] GSC queries: find pages ranking 8–20 and improve them (intro, FAQ, internal links).
- [ ] Add curated facet landings where GSC shows demand (impressions on filter-like queries).
- [ ] Expand unique content to the top 300 SKUs; build price-list pages.
- [ ] Bing AI Performance: check which pages get cited and replicate the pattern.
- [ ] Fix any Merchant Center disapprovals (price mismatch, missing GTIN).

### 7.6 Days 61–90

- [ ] Bangla phase-2 decision based on Bangla query impressions.
- [ ] Content refresh cadence: monthly price-list updates, quarterly guide reviews.
- [ ] Digital PR: a "PC build price index BD" monthly data piece (a link magnet that the local press and AI engines can cite).
- [ ] Audit cannibalization between clients that sell overlapping catalogs.

### 7.7 KPIs

| KPI | Source | 90-day target (estimate, per client) |
|---|---|---|
| Indexed product URLs / submitted | GSC Page indexing | ≥ 70% |
| Valid merchant listing items | GSC Merchant listings / Merchant Center | ≥ 95% of in-stock SKUs |
| Non-branded impressions and clicks | GSC Performance (filter out brand) | Growing week over week; first 1k clicks/month |
| Queries in top 10 | GSC | 200+ (mostly model numbers and long tail) |
| CWV pass rate (mobile) | CrUX / RUM | ≥ 75% of page loads "good" on all 3 |
| Bing / Copilot citations | Bing WMT AI Performance | Non-zero and growing |
| AI referrals | GA4 (chatgpt.com, perplexity.ai, copilot) | Tracked; baseline |
| GBP actions (calls, directions, site clicks) | GBP Performance | Per showroom baseline, then +20%/month |
| Reviews | Site + GBP | 50+ product reviews; 30+ GBP reviews per showroom |
| Referring domains (relevant) | Bing WMT / Ahrefs | 20+ (brands, banks, directories, press) |
| Organic revenue and conversion rate | GA4 | Baseline at 90 days |

---

## 8. Design implications (Figma changes)

Each item is a concrete UI element or section to add or change. "All" means it applies across tenants and themes. Bangla text uses Hind Siliguri as already decided.

### 8.1 Global

1. **Breadcrumb on every page except the home page**, visible on mobile too (a single scrollable line). It is a real link trail, not decorative.
2. **Language switcher (EN / বাংলা)** in the header and footer. It is a link, not a dropdown that auto-redirects.
3. **Footer trust block:** registered business name, trade license, TIN/DBID, showroom addresses with hours, hotline, payment logos (bKash, Nagad, Visa, Mastercard, Amex, COD) and policy links. No vendor "Powered by" link (or a nofollow text credit).
4. **Mega menu built from real links**, including curated facet links ("Gaming laptops", "RTX 5060 cards", "Laptops under ৳60k").
5. **Header search** must not render a results page that looks indexable (a design note for devs: the results page template has no SEO text block).

### 8.2 Category and facet landing

6. **Category intro text block above the grid**: H1, 2-line clamp with "Read more" (the full text stays in HTML), plus a "Price updated {date}" chip.
7. **Facet chips row** (brand, key spec, price band) styled as links to curated landings, separate from the filter panel.
8. **Filter panel with applied-filter chips** (UX), with no pagination reset bugs. Empty results get a dedicated "no products" state (the server returns 404).
9. **Numbered pagination** (with "Load more" optional on top), showing the page numbers.
10. **Below-grid SEO zone:** price-range table ("Entry ৳45k–60k / Mid ৳60k–100k / High ৳100k+"), buying-guide section (H2 blocks), FAQ accordion, "Top picks" cards with a one-line reason, brand link cloud.

### 8.3 Product page

11. **Price block redesign**: cash/online price (primary), regular price (secondary, labelled "Regular price (EMI/card)"), "EMI from ৳X/month", **"Price updated: 1 Dec 2026"**, stock status per showroom ("Available at Multiplan · Out at IDB").
12. **"Price of {model} in Bangladesh" answer box**: a single sentence with price, date and EMI, as plain text, placed high on the page.
13. **Spec table as a real HTML table** (grouped rows, not images, not hidden behind a JS-only tab). If tabs are used, all tab content is in the DOM.
14. **Unique content sections:** "Our take" (tenant intro), **Pros / Cons**, **Best for** tags, **What's in the box**, **Warranty card** (duration, provider, service center, process).
15. **Delivery estimator** (district dropdown, then days and cost) and **payment options** row (bKash, Nagad, card, COD, EMI banks).
16. **Original photo gallery** with a slot for "Showroom photos" and "Customer photos"; image alt is editable in the CMS.
17. **Review module**: star summary, distribution bars, verified-buyer badge, photos, helpful votes, a "Write a review" CTA, and an **empty state that does not show "0 reviews" stars** (also no schema).
18. **Q&A module**: ask a question, staff answers with name and role, a search box within Q&A.
19. **Price-history widget** (a line chart of the last 90/180 days plus "lowest in 90 days"). It must also render a text summary ("Lowest: ৳182,000 on 12 Oct 2026"). Unique data no competitor shows.
20. **Alternatives block for out-of-stock** (same spec, nearby price) and **Discontinued banner** with a successor link.
21. **Compare button** that leads to curated comparison pages when one exists.
22. **Bangla summary block** (a short Bangla paragraph and Bangla FAQ) on English product pages.

### 8.4 Content and trust

23. **Article template** with an **author box** (photo, name, role, experience, link to the author page), **published and last-updated dates**, table of contents, "Short answer" summary box at the top, comparison tables, product cards inline, FAQ accordion.
24. **Author profile page** template.
25. **Comparison page template**: two product headers with prices, a sticky spec-diff table (highlight the winner per row), verdict box ("Pick A if… / Pick B if…"), and the products' buy buttons.
26. **Price-list page template**: a full-width sortable table with an "Updated" date and links.
27. **PC Builder**: "Share build" creates a page with its own URL. The design needs a **curated build page** template (hero, component table with prices, total, performance expectations, wattage, notes, author, "Customize this build" CTA).
28. **Brand hub template**: brand intro, official warranty/distributor info, category tiles, best sellers, guides.
29. **EMI hub page**: bank table, calculator, eligibility FAQ.

### 8.5 Local

30. **Store locator** (list plus map) and a **per-showroom page** template: NAP, embedded map, Friday/holiday hours, photos, "How to find us" (market, floor, shop no., landmark), phone/WhatsApp buttons, local stock, staff, GBP review snippet and a "Review us on Google" link.

### 8.6 States and system

31. **404 page** design (search, categories, popular products).
32. **"Notify me" / pre-order states** and **"Call for price" state** (no ৳0 ever displayed).
33. Reserve fixed space for badges and banners (cookie, app, campaign) to protect CLS; a skeleton for the price never shifts the layout.

---

## Appendix A: sources

**Google**
- AI features and your website: https://developers.google.com/search/docs/appearance/ai-features
- Merchant listing structured data: https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
- Shipping policy (ShippingService): https://developers.google.com/search/docs/appearance/structured-data/shipping-policy
- Blog, "More ways to share shipping and returns" (Nov 2025): https://developers.google.com/search/blog/2025/11/more-ways-to-share-shipping
- Product variants: https://developers.google.com/search/docs/appearance/structured-data/product-variants
- FAQ (deprecated 2026): https://developers.google.com/search/docs/appearance/structured-data/faqpage
- Simplifying search results (June 2025): https://developers.google.com/search/blog/2025/06/simplifying-search-results
- Sitelinks search box farewell: https://developers.google.com/search/blog/2024/10/sitelinks-search-box
- Site names: https://developers.google.com/search/docs/appearance/site-names
- Review snippets: https://developers.google.com/search/docs/appearance/structured-data/review-snippet
- Pagination and incremental loading: https://developers.google.com/search/docs/specialty/ecommerce/pagination-and-incremental-page-loading
- Faceted navigation: https://developers.google.com/search/docs/crawling-indexing/crawling-managing-faceted-navigation
- Build a sitemap: https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
- Image sitemaps: https://developers.google.com/search/docs/crawling-indexing/sitemaps/image-sitemaps
- Canonicalization: https://developers.google.com/search/docs/crawling-indexing/canonicalization
- HTTP status codes: https://developers.google.com/search/docs/crawling-indexing/http-network-errors
- Ask Google to recrawl: https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl
- JavaScript SEO basics: https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics
- Localized versions (hreflang): https://developers.google.com/search/docs/specialty/international/localized-versions
- Spam policies: https://developers.google.com/search/docs/essentials/spam-policies
- Core Web Vitals: https://web.dev/articles/vitals
- Merchant Center supported countries: https://support.google.com/merchants/answer/160637 · beta countries: https://support.google.com/merchants/answer/7101265 · unsupported-country fix (lists BD as beta): https://support.google.com/merchants/answer/12472394 · local inventory ads: https://support.google.com/merchants/answer/14615117
- Search Console shopping reports: https://support.google.com/webmasters/answer/12660034
- Business Profile guidelines: https://support.google.com/business/answer/3038177

**Other engines and AI**
- IndexNow: https://www.indexnow.org/documentation
- Bing AI Performance (Feb 2026): https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview · update (June 2026): https://blogs.bing.com/search/June-2026/New-AI-Visibility-Insights-in-Bing-Webmaster-Tools-Intents-Topics-Citation-Share-Compare
- OpenAI crawlers: https://developers.openai.com/api/docs/bots · ChatGPT product discovery: https://openai.com/index/powering-product-discovery-in-chatgpt/
- Perplexity crawlers: https://docs.perplexity.ai/guides/bots
- Anthropic crawlers: https://support.claude.com/en/articles/8896518
- Cloudflare AI-crawler default block (July 2025): https://cloudflare.com/press-releases/2025/cloudflare-just-changed-how-ai-crawlers-scrape-the-internet-at-large
- llms.txt and Google: https://www.seroundtable.com/google-ai-llms-txt-39607.html · https://searchengineland.com/google-says-normal-seo-works-for-ranking-in-ai-overviews-and-llms-txt-wont-be-used-459422 · https://www.searchenginejournal.com/googles-llms-txt-guidance-depends-on-which-product-you-ask/575431/
- AI Mode language expansion: https://www.seroundtable.com/google-ai-mode-expands-40232.html
- Ahrefs AI Overview brand factors: https://ahrefs.com/blog/ai-overview-brand-correlation/

**Bangladesh**
- DataReportal Digital 2026 Bangladesh: https://datareportal.com/reports/digital-2026-bangladesh
- Digital Commerce Operation Guidelines 2021 overview: https://www.thedailystar.net/law-our-rights/news/overview-the-digital-commerce-operation-guidelines-2021-2128871
- DBID: https://www.thedailystar.net/business/economy/news/nid-sufficient-securing-digital-business-id-3060886

**Competitor evidence** (raw files in the session scratchpad, not committed)
- Star Tech live: `/robots.txt`, `/sitemap.xml`, `/laptop-notebook`, `?page=2`, `?filter_status=7&sort=p.price&order=ASC`, `/msi-katana-15-hx-b14wek-core-i7-qhd-gaming-laptop`, `/asus-tuf-gaming-b850m-plus-wifi-motherboard`, home.
- Ryans (Wayback): robots.txt and sitemaps (2026-05-01), category (2026-10-15), product (2025-08-27), home (2026-11-22).
- Tech Land (Wayback): robots.txt and sitemaps (2026-05-04), category (2025-11-13), product (2026-07-15), home (2026-09-13); CDX index showing the `?search=` spam URLs (May 2026).
