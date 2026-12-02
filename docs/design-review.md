# Design Review — White-label Tech Store (Figma)

Reviewed 2026-12-01. Figma file: https://www.figma.com/design/XlHxTqtXj2tf95Hhx6WPWV
Reviewed as: UX reviewer, visual designer, conversion (CRO) critic, SEO specialist and front-end dev hand-off.

Scope reviewed: 46 desktop screens (+ auth A/B/C), 12 mobile screens, Tablet, Variations & Themes, the two client sites, the Strategy page (incl. the existing SEO spec).
SEO research is in [seo-research.md](seo-research.md).

Severity: **P0** = blocks launch or loses traffic or money · **P1** = clear loss of quality or conversion · **P2** = polish or nice to have.

---

## 1. Verdict

The file has **feature parity with Star Tech, Ryans and Techland**: catalogue, PC builder, compare, EMI, bKash/Nagad, B2B, warranty, store locator and so on. The flows hang together and the prototype works.

The main weaknesses:
1. **It looks like the competitors.** Blue header, orange CTAs, dense cards: a shopper could mistake it for Star Tech. Feature parity is there; there is no reason to pick it over the incumbents.
2. **Mobile is under-designed.** It has 12 screens against 46 on desktop, yet most BD shoppers browse on phones, and Google indexes the mobile version.
3. **It has no SEO advantage yet.** The SEO spec is good on paper, but the pages that win long-tail traffic (price lists, X vs Y, shareable builds, brand hubs, Bangla pages) are not designed.
4. **White-label sameness.** Every client gets the same layout with a new colour and logo. This hurts both the sales pitch and SEO (identical page templates and copy across domains).

---

## 2. Global / visual

| # | Sev | Finding | Fix |
|---|---|---|---|
| G1 | P1 | **CTA colour logic is inconsistent.** "Buy Now" is blue on cards but orange on the product page. Search, PC Builder, Subscribe and Place Order are also orange, so orange means "everything". | One rule: **accent (orange) = buy/commit only**, primary (blue) = navigation and secondary actions. The Search button should be neutral or primary. |
| G2 | P1 | **Header is 3 stacked bars (~150px)** before any content; on a 768px laptop screen that is 20% of the screen. | Collapse to one sticky row on scroll (logo · search · icons); top utility bar hides on scroll. Design the "scrolled header" state. |
| G3 | P1 | **Product titles truncate to 1 line** ("ASUS TUF Gaming F15 FX5…"). Buyers compare by model number, which is cut off. | Two-line titles; model number always visible. |
| G4 | P1 | **Cards are dense and same-weight**: badge, 3 specs, price, old price, EMI, stock, Buy Now, compare and wishlist all compete. | Hierarchy: image → title → price (largest) → one line of key specs; EMI and stock as small meta; secondary actions only on hover (desktop). |
| G5 | P2 | Brand row uses **text pills**, not logos. Blog cards use **placeholder icons**, not images. | Real brand logos (monochrome, colour on hover) and article cover images. Placeholders make the home page look unfinished in client demos. |
| G6 | P2 | Typography is **Inter everywhere**, so the template has no voice. | Let each theme set a display font for headings (Mihan → Poppins, Arvex → Montserrat already exist); body stays Inter / Hind Siliguri. |
| G7 | P2 | **No dark mode**, which is common for gaming/PC audiences in 2026. | Add a "Dark" variable mode (needs a free mode slot: see open decision on removing a demo theme). |
| G8 | P1 | Small grey text (11–12px captions such as EMI lines and spec bullets) is borderline for contrast and legibility on low-end Android screens. | Minimum 12px on desktop and 13px on mobile; muted text ≥ 4.5:1. |

## 3. Home

| # | Sev | Finding | Fix |
|---|---|---|---|
| H1 | P1 | Hero is good, but the **side banners repeat the hero's job**; there is no personal or returning-user content. | Add a **"Continue where you left off"** row (recently viewed and the saved PC build) for returning users. |
| H2 | P1 | Missing high-intent entry points: **Shop by budget** (under ৳50k / 80k / 1.2L), **Shop by need** (gaming, office, students, editing), **PC Builder showcase** (popular builds with prices). | Add 2–3 compact sections; they double as SEO internal links. |
| H3 | P1 | **No trust or social proof block**: review count, showrooms, years in business, "genuine product" proof, Google rating. | A trust strip with real numbers, plus a showroom carousel (photo, area, "open now"). |
| H4 | P2 | Home has **no SEO text or FAQ** ("Laptop shop in Bangladesh"). | Short collapsible about/FAQ block above the footer, written per client (unique copy). |
| H5 | P2 | Flash Deals has a timer but no **stock left / claimed %** bar, the main urgency cue. | Progress bar "62% claimed". |

## 4. Category / listing

| # | Sev | Finding | Fix |
|---|---|---|---|
| C1 | P0 (SEO) | No **price-list table** ("Laptop price list in Bangladesh, December 2026"). This format ranks for "{category} price in BD" and is easy for AI answers to cite. | Add a table below the grid: model · key spec · price · stock, with a **"Prices updated: 1 Dec 2026"** date. |
| C2 | P1 | SEO text sits at the bottom only. There is **no intro line at the top, no FAQ, and no sub-category or brand chips with counts linking to indexable landing pages.** | Short intro (2 lines, expandable) under the H1; FAQ accordion at the bottom; chips such as "ASUS laptops (214)" linking to `/laptop/asus`. |
| C3 | P1 | Filters: no **"Apply / X results"** on desktop for multi-select, no filter search for long lists (only Brand has one), no **saved filters or alerts** ("notify me when an RTX 4060 laptop is under ৳1.2L"). | Add a filter-based price alert. It is a differentiator and builds the email/SMS list. |
| C4 | P2 | Grid only. No **list view with specs** for power users comparing many models. | The toggle exists; design the list-view state. |
| C5 | P2 | Floating compare bar sits mid-grid in the mock, so it looks like it overlaps cards. | Show it docked at the bottom of the viewport. |

## 5. Product page

The page is strong: spec table, EMI table, outlet stock, frequently-bought-together, Q&A and reviews.

| # | Sev | Finding | Fix |
|---|---|---|---|
| P1 | P1 | **No price history / "price drop" chart.** BD shoppers watch prices closely, and this is a strong trust and SEO signal. | 90-day price chart plus a "Notify me below ৳X" button. |
| P2 | P1 | **Description is 3 lines.** A thin description, identical across clients, is a duplicate-content risk for the white-label model. | Template for long-form: "Who is it for", pros and cons, "vs similar model", what's in the box. Unique per client. |
| P3 | P1 | **No "last updated" or "reviewed by" info**, so there is no E-E-A-T signal on the product content. | "Specs verified by {staff}, 28 Nov 2026" line. |
| P4 | P1 | No **video / unboxing**, and no **real-photo gallery** from customers. | Video slot in the gallery, and photos in reviews (the filter exists, but no photos are shown). |
| P5 | P2 | No **"Compare with similar"** inline table (this model vs 2 alternatives). | Mini-compare row linking to the X vs Y page (SEO). |
| P6 | P2 | Warranty is a tab with no detail. | Warranty card: duration, service centre, claim process. |
| P7 | P1 | **Mobile product page shows only the top fold** (953px tall). Specs, reviews, Q&A and FBT are not designed for mobile. | Full-length mobile product page. |

## 6. Cart, checkout, payment

| # | Sev | Finding | Fix |
|---|---|---|---|
| K1 | P1 | **Checkout shows the full mega-menu header and footer.** Every link out is a leak. | Minimal checkout header: logo, "Secure checkout", help phone. Minimal footer. |
| K2 | P1 | Form is long: division / district / upazila plus address before the shopper sees the delivery cost. | Phone number first → look up the saved address. Smart address autocomplete (area search). Show delivery date ("Arrives Thu, 4 Dec"), not only "2–3 days". |
| K3 | P2 | 9 payment tiles of equal weight. | Group them: Mobile wallets / Cards & EMI / Cash on delivery, with the last-used method preselected. |
| K4 | P2 | No **order-bump** at checkout (extended warranty, Office licence, laptop bag). | One optional add-on row; high margin. |

## 7. PC Builder

| # | Sev | Finding | Fix |
|---|---|---|---|
| B1 | P1 | Builds are private. **A shared build should be a public, indexable page** (`/builds/rtx-4060-gaming-pc-150k`) with an image, parts, total and "Buy this build". | Design a public "Build page" plus a "Community builds" gallery. Strong SEO and social content. |
| B2 | P2 | No **performance estimate** (expected FPS in popular games / render score). | Small "What this build can do" card. |
| B3 | P2 | No **budget start** ("I have ৳1,00,000, suggest a build"). | Entry option at the top of the builder. |

## 8. Account & auth

| # | Sev | Finding | Fix |
|---|---|---|---|
| A1 | P2 | Dashboard has large empty areas. | Add "Recommended for you" / "Your saved build dropped ৳2,400". |
| A2 | P1 | No **return / replacement request flow** (only a refund status screen). | Request → reason → photos → pickup slot → status. |
| A3 | P2 | No **notification centre** and no **invoice / download PDF** screen. | Add both. |
| A4 | done | Auth redesigned (A / B / C). | Delete A once C is approved. |

## 9. Mobile & tablet (largest gap)

| # | Sev | Finding | Fix |
|---|---|---|---|
| M1 | **P0** | **12 mobile screens against 46 desktop.** Missing on mobile: login/OTP, all payment gateway screens, order tracking, account sub-pages, wishlist, store locator, blog, help, EMI calculator, empty states, 404, offers, brands, laptop finder. | Design all of them; most are single-column versions of the desktop screens. |
| M2 | P1 | Mobile home (1102px) has only hero and flash deals; desktop home has 9 sections. | Full-length mobile home. |
| M3 | P1 | Mobile filter sheet lacks processor, GPU, display and the other spec filters. | Accordion groups as on desktop. |
| M4 | P2 | No **app-like patterns**: pull-to-refresh, swipe gallery, "Add to home screen" (PWA) prompt. | Add a PWA install banner. It is cheap and gives repeat visits. |

## 10. Pages that do not exist yet

**P0 = needed for SEO at launch.**

| Page | Sev | Why |
|---|---|---|
| **Bangla (বাংলা) versions** of the key templates | P0 | The header has an EN/বাং toggle, but no Bangla screen exists. Bangla queries ("ল্যাপটপের দাম") have far less competition. Design how Bangla fonts, line-heights and long words behave. |
| **Brand page** (`/brand/asus`) | P0 | Only an A–Z index exists. A brand hub (banner, categories, best sellers, official-partner proof) ranks for "{brand} price in BD". |
| **Price list pages** (`/price-list/laptop`) | P0 | High-volume keyword format. |
| **X vs Y compare page** (indexable, with a written verdict) | P1 | Captures "vs" searches; the current compare tool is not crawlable content. |
| **Public PC build page and community builds** | P1 | See B1. |
| **Store / showroom detail page** (`/stores/agargaon`) | P1 | Local SEO and Google Business Profile landing pages; the locator lists stores but has no per-store page. |
| **Author / expert profile page** | P1 | E-E-A-T for buying guides. |
| **Deal / campaign landing template** (11.11, Eid, Black Friday) | P1 | Seasonal traffic spikes. |
| Return request, invoice, notifications | P1 | See A2 / A3. |
| Cookie / consent banner, maintenance page, 500 error | P2 | Launch hygiene. |
| **Admin / CMS screens** (theme, logo, SEO overrides, banners) | P1 | White-label promise: each client edits their own titles, intro text and banners. Without it the SEO spec cannot be applied per client. |

## 11. White-label strategy

1. **Layout presets, not only colour.** Offer 3 home layouts (Classic grid, Editorial/visual, Deal-heavy) and 2 header styles (from the Variations page). Clients then look different, which helps sales and avoids an identical footprint across domains.
2. **Unique content per client is required** (see SEO research): intro texts, product descriptions, store pages and blog. The design should show **where client-specific copy goes** (marked slots).
3. **Per-client trust assets**: real showroom photos, team, trade licence / VAT reg number in the footer, and links to verified social profiles.

## 12. Errors in the existing SEO spec (Strategy → S2)

| Item | Problem | Correct |
|---|---|---|
| "WebSite + SearchAction (sitelinks search box)" | Google **removed the sitelinks search box in Nov 2024**. | Keep WebSite (site name) without promising a search box. |
| Product FAQ shown as expandable rich result in the SERP preview | FAQ rich results were limited to government/health sites in Aug 2023, and Google stopped showing them entirely in May 2026 (per the SEO research). They will not show for a shop. | Keep the FAQ content on the page (it helps AI answers), but remove the expandable FAQ from the SERP mock. |
| Product structured data | Missing `shippingDetails`, `hasMerchantReturnPolicy`, `priceValidUntil`, `gtin`/`mpn`, and the image list Google needs for **merchant listings**. | Add them; set the shipping and return policy at Organization level. |
| URL: product at root, but preview shows `laptop › asus` | The URL scheme and breadcrumb display disagree. | Choose one: `/laptop/asus-tuf-gaming-f15-fx507zc4` (category in path), or root URLs with BreadcrumbList. Root URLs are safer when products move between categories. |
| Price block | Our product page shows a struck-through old price next to a separate "Regular price". If that old price is not a real former selling price, it is misleading, and Google may ignore or penalise it. | Mark up the cash price. Show the EMI/card "regular" price as a separate line, not as a strikethrough. |
| Footer | No trade licence, TIN or DBID. BD Digital Commerce guidelines (2021) require them, and they are a trust signal. | Add a legal/trust row to the footer component. |
| Missing | No Merchant Center feed, IndexNow, Google Business Profile, AI crawler policy, or white-label duplicate-content plan. | See seo-research.md. |

## 13. Priority plan

| Order | Work | Size |
|---|---|---|
| 0 | Read seo-research.md: launch checklist, white-label duplicate-content plan, AI crawler allowlist (Cloudflare blocks AI crawlers on new domains by default) | – |
| 1 | Fix the SEO spec errors (section 12) and add the price-list, brand, X vs Y, store-detail and build-share templates | M |
| 2 | Mobile: full home, full product page, auth, payments, account, tracking (M1–M2) | L |
| 3 | CTA colour rule, collapsed sticky header, 2-line titles, card hierarchy (G1–G4) | S |
| 4 | Product page: price history, long-form description slots, reviewed-by line, video (P1–P4) | M |
| 5 | Minimal checkout, delivery-date estimate, grouped payments (K1–K3) | S |
| 6 | Bangla versions of Home, Category and Product | M |
| 7 | Home additions: budget/need/build rows, trust and showrooms, recently viewed | M |
| 8 | Layout presets for white-label, plus admin/CMS screens | L |

---

## 14. Status: implemented in Figma (2026-12-01)

| Item | Status |
|---|---|
| G1–G4 CTA rule, compact sticky header (component), 2-line titles, card hierarchy, "Add to Cart" on cards | Done |
| Footer legal row (Trade licence / TIN / BIN / DBID) | Done (all pages) |
| SEO spec corrections + "2026 update" section | Done (Strategy → S2) |
| New SEO templates: Brand hub, Price list, X vs Y, Public PC build, Showroom, Author, Campaign (47–53) | Done (Desktop + both clients) |
| Product page: price block fix, price updated, quick answer, price history + alert, Our take / pros-cons / best for / box / warranty, Bangla summary, compare links, video thumb | Done |
| Category: intro, updated chip, brand landing links, price table, FAQ, docked compare tray | Done |
| Home: continue-where-left-off, budget/need, PC builds, showrooms + Google rating, about/FAQ, brand wordmarks, blog images, claimed bar | Done |
| Checkout: minimal header component, slim footer, delivery date | Done (payment grouping still open) |
| Mobile: +26 screens (auth, payments, account, full home/PDP, SEO pages, info & states) | Done (38 mobile screens total) |
| Bangla versions of Home / Category / Product (B01–B03) | Done (interface text; long descriptions still English) |
| Layout presets A Classic / B Editorial / C Deals-first | Done (Variations page) |
| Admin panel: A Classic (20 screens) + B Modern (12 screens) | Done; see admin-panel-spec.md |
| Dark mode | Done: new **Appearance** variable collection (Light / Dark). Every theme, including Mihan & Arvex, gets dark mode; brand text auto-lightened to pass WCAG AA. Samples D1–D8 on the Variations page |
| Mobile filter sheet with all spec filters (M3) | Done: M39 |
| Grouped, configurable payments (K3) | Done: desktop checkout (template + both clients), mobile M40, admin B13 Payment gateways (bKash, Nagad, Rocket, Upay, SSLCOMMERZ, aamarPay, ShurjoPay, COD rules, showroom, bank, Stripe: keys, sandbox/live, fees, limits, display rules, order) |
| Tablet versions of new pages | Done: T47–T53 (834 px) |
| Still open | Photos inside product reviews; tablet versions of account / auth screens |
