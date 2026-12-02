# Competitor Frontend Feature Inventory: Star Tech, Tech Land BD, Ryans

Research date: 2026-12-01. Purpose: a list of features for an original competitor storefront. It covers functionality only; we are not copying any site's visual design.

## Sources and confidence

| Site | Access | Confidence |
|---|---|---|
| startech.com.bd | **Fully fetched** (server-rendered HTML). About 25 pages parsed: home, category, search, 2 product pages (in stock and out of stock), PC builder, builder "choose" page, compare, an anonymous cart with 1 item, one-page checkout, login, register, offers, brands, contact/store locator, blog, laptop finder, EMI terms, policies. | High: observed directly |
| techlandbd.com | **Blocked**: Cloudflare "Attention Required" 403 for both WebFetch and curl. Did not try to get around it. | Medium-low: web search snippets + known URLs |
| ryans.com | **Blocked**: Cloudflare "Just a moment" JS challenge, 403. Did not try to get around it. | Medium-low: web search snippets + known URLs |

Items marked *(search)* came from search-indexed snippets of the live site. Items marked *(unverified)* are plausible or known from earlier versions of the site but were not confirmed this session. Check them in a real browser before relying on them.

---

## 1. Per-site summary

### Star Tech (startech.com.bd)
- **Positioning:** The largest BD tech retailer. "Best Price, Product, After-sales Customer Service & Fastest Delivery". 20+ physical stores. Range now goes well beyond computers into appliances (AC, geyser, fridge, washing machine), lifestyle/health (BP monitor, trimmer), gadgets, drones, Starlink. Hotline 16793 (9 AM-8 PM).
- **Built on:** a customized OpenCart (`route=checkout/cart/add`, `product/manufacturer`, `account/*`). Pages are server-rendered with AJAX cart and compare.
- **Nav structure:**
  - Header: logo, search, Offers ("Latest Offers"), seasonal campaign link (e.g. "Winter Fest – Special Deals"), PC Builder button, Compare (count), Account (Register / Login), Cart (count, opens a side drawer).
  - Below it, a horizontal mega menu with 16 top categories: Appliance, Desktop, Laptop, Component, Monitor, Power, Phone, Tablet, Office Equipment, Camera, Security, Networking, Software, Server & Storage, Accessories, Gadget, plus more.
  - Each category opens subcategories, then brand links under them, a "Show All X" link, and tool links (Laptop Finder, AC Ton Calculator, Load Calculator).
- **UX strengths:**
  - Very deep spec filters.
  - Key-spec bullets on product cards.
  - Two prices everywhere: cash discount price vs regular price, with EMI per month.
  - Strong PC builder: wattage estimate, print, screenshot, quote, save.
  - Laptop Finder wizard.
  - Store pickup at checkout, with a branch picker.
  - Star Points loyalty.
  - Gift vouchers bundled with products.
  - Branch locator with phone numbers per department.
  - Structured blog.
- **UX weaknesses:**
  - Sort has only 3 options (Default, Price ↑, Price ↓). No newest, popular or rating sort.
  - No grid/list toggle.
  - Classic numbered pagination with a full page reload.
  - Filters reload the page. No applied-filter chips.
  - No wishlist icon in the header ("Save" exists only on the product page).
  - Login is by phone only. Registration is multi-step. Many policy pages are plain text.
  - No order-tracking page without logging in.
  - No reviews on most products ("Be the first...").
  - An important checkout notice appears only in Bangla.
  - Category spec filters are long, uncollapsed checkbox lists.

### Tech Land BD (techlandbd.com), blocked
- **Positioning:** Founded 2016. Strong in PC components, gaming PCs and custom builds. Expanding into home appliances (Hisense AC and washing machines) *(search)*. Tagline: "Trusted Retail Computer Store in Bangladesh".
- **Built on:** OpenCart-derived URLs such as `index.php?route=extension/pc_builder/...`, `product/catalog`, `/registration`. Dev and demo subdomains (`alpha.`, `demo.`) suggest a re-platform may be under way *(search)*.
- **Nav structure:**
  - Header: search, Offers, PC Builder, Compare, Wishlist (with counter and a "View Wishlist" link), Account, Cart *(search)*.
  - Category menu covering components, laptops, desktops, appliances, brand stores (e.g. logitech-brand).
- **Notable:**
  - Ready-made PC pages: `/custom-pc-builds`, `/budget-pc`, gaming PCs, corporate PCs.
  - PC builder with a "Build your own PC" page, plus a separate `/pc-builder-category` listing page and `pc_builder_search`. Shows a selected-items counter, total, and **PDF download** *(search)*.
  - Offers are split into `/offers/general/*` and `/offers/campaigns/*` (e.g. "Build PC Day", "Ryzen PC build offer", "upcoming"), plus an `/offer-products` listing *(search)*.
  - **EMI table on product pages**: monthly instalment per tenure, 3-12 months *(search)*.
  - Payment terms page lists Cash, Visa, Mastercard, AmEx, bKash, Nagad, Upay, Rocket, Nexus Pay and bank transfer, and shows surcharge % per method *(search)*.
  - Wishlist plus "Compare this Product" on listing cards *(search)*.
- **Weaknesses:**
  - Stale SEO titles ("price in Bangladesh 2023").
  - Aggressive bot blocking, which also hurts link previews and some crawlers.
  - Surcharges on mobile financial services (MFS) are disclosed on a separate page.

### Ryans (ryans.com, "Ryans Computers"), blocked
- **Positioning:** A long-established IT retailer with 21+ physical stores. Strong corporate/B2B focus: tailored IT solutions, quotations, bulk purchase. Has its own in-house brand ("Ryans" servers/PCs) and a 24/7 contact center *(search)*.
- **Nav structure:**
  - Header: PC Builder (`/pc-builder`, "PC Builder BD – Build Your Dream PC"), Offers (`/offers`), Compare, Account, Cart, Store link *(search)*.
  - Footer-style links include Offer, New Arrival and Store *(search)*.
  - Pages: `/page/faq`, `/page/about-us`, `/page/emi-facility`, `/page/order-procedure`, `/page/branches/<slug>` (one page per branch), `/brand/<brand>`, `/blog/category/<cat>` *(search)*.
- **Product page:**
  - Product ID, **Special Price vs Regular Price**, "Quick Overview" key-spec block, full spec table, "Customer Reviews" section *(search)*.
  - Disclaimer that availability and final price are confirmed before an order is processed *(search)*.
- **Order flow:**
  - A documented status timeline: Placed → Confirmed → Handed to courier / Ready for pickup → Completed.
  - SMS when the order is shipped. Status is visible in the customer dashboard *(search)*.
- **EMI:**
  - In store: 0% for 3/6/9/12 months, credit card only.
  - Online: 9 months via listed banks, minimum BDT 5,000.
  - Applies only to the regular price *(search)*.
- **Filters:** brand, price, availability, features, key specs *(search, FAQ)*.
- **Weaknesses:**
  - Less clear consumer-facing tooling (no confirmed finder or calculators).
  - Content is fragmented across several domains (ryanscare.com, ryanssoft.com).
  - Heavy bot challenge.

---

## 2. Unified page / template list

| # | Page / template | Star Tech | Techland | Ryans |
|---|---|---|---|---|
| 1 | Home | ✓ | ✓ | ✓ |
| 2 | Category listing (with filters) | ✓ `/laptop-notebook` | ✓ | ✓ |
| 3 | Subcategory / spec landing (e.g. "Core i5 Laptop", "OLED Laptop") | ✓ | ✓ | ✓ |
| 4 | Brand-in-category page (e.g. `/hp-laptop`) | ✓ | ✓ | ✓ `/brand/x` |
| 5 | Brand index A–Z | ✓ `/product/manufacturer` | ? | ? |
| 6 | Search results | ✓ `/product/search?search=` | ✓ | ✓ |
| 7 | Product detail | ✓ | ✓ | ✓ |
| 8 | Ask question / write review form page | ✓ `/account/question`, `/account/review` | ? | reviews ✓ |
| 9 | Compare | ✓ `/product/compare` | ✓ | ✓ |
| 10 | PC Builder (main) | ✓ `/tool/pc_builder` | ✓ `/pc_builder` | ✓ `/pc-builder` |
| 11 | PC Builder: choose component (filtered list) | ✓ `/choose?component_id=` | ✓ `/pc-builder-category` | ✓ (unverified) |
| 12 | PC Builder: print view / quote | ✓ `print_pc`, `quote` | PDF ✓ | ? |
| 13 | Saved PCs (account) | ✓ `/account/save_pc` | ? | ? |
| 14 | Ready-built / custom PC listings | ✓ `/special-pc`, `/ai-pc` | ✓ `/custom-pc-builds`, `/budget-pc` | ✓ (Ryans brand PCs) |
| 15 | Laptop Finder wizard | ✓ `/tool/finder` + results | ✗ | ✗ |
| 16 | Calculators (AC ton/BTU, UPS/IPS load) | ✓ | ✗ | ✗ |
| 17 | Offers index | ✓ `/information/offer` | ✓ `/offers/general` | ✓ `/offers` |
| 18 | Offer detail | ✓ `/offer/info?offer_id=` | ✓ | ✓ |
| 19 | Campaign / festival landing (product sets, flash sale) | ✓ `/winter-fest`, `/campaign/product_set` | ✓ `/offers/campaigns/*`, `/offer-products` | ✓ |
| 20 | Cart (full page) + mini-cart drawer | ✓ | ✓ | ✓ |
| 21 | Checkout (one-page) | ✓ `/checkout/onepagecheckout` | ✓ | ✓ |
| 22 | Order success / payment result | ✓ (implied) | ✓ | ✓ |
| 23 | Login | ✓ (phone + password) | ✓ | ✓ |
| 24 | Register (multi-step, OTP) | ✓ `/register/init` | ✓ `/registration` | ✓ |
| 25 | Forgot password | ✓ `/account/forgotten` | ✓ | ✓ |
| 26 | Account dashboard + subpages (orders, wishlist, saved PCs, points, addresses, profile, password, questions, reviews) | ✓ (login-gated) | ✓ | ✓ (order status) |
| 27 | Wishlist | ✓ ("Save") | ✓ | ? |
| 28 | Store locator / contact | ✓ `/information/contact` | ✓ | ✓ `/page/branches/*` |
| 29 | Single branch page | ✗ (cards) | ? | ✓ |
| 30 | Blog home / category / article | ✓ `/blog`, `/blog/<cat>` | ? | ✓ `/blog/category/*` |
| 31 | EMI terms / bank list | ✓ `/emi-terms` | ✓ (on product page) | ✓ `/page/emi-facility` |
| 32 | Delivery info | ✓ `/online-delivery` | ✓ | ✓ |
| 33 | Payment terms (MFS charges) | (in checkout) | ✓ `/payment-terms` | ? |
| 34 | Order procedure / how to buy | ✗ | ? | ✓ `/page/order-procedure` |
| 35 | Policies: privacy, terms/warranty, refund & return | ✓ | ✓ | ✓ |
| 36 | Loyalty points policy | ✓ `/star-point-policy` | ✗ | ✗ |
| 37 | FAQ | ✗ (FAQ is in product descriptions) | ? | ✓ `/page/faq` |
| 38 | About, Career, Affiliate program | ✓ all three | about ✓ | about ✓ |
| 39 | Service center / repair request, home service (external subdomain) | ✓ `service.startech.com.bd` | ? | ✓ (ryanscare) |
| 40 | Complaint portal (external) | ✓ `complain.startech.info.bd` | ✗ | ✗ |
| 41 | Corporate / B2B quote request | partial (PC builder quote, corporate email) | corporate PCs | ✓ (strong) |
| 42 | 404 / empty states | ✓ ("Oops! Your shopping cart is empty!") | | |

---

## 3. Page-by-page components and functionality

### 3.1 Home
- Hero carousel (campaign banners) plus side promo banners. Banners carry UTM tags.
- **News/announcement ticker** (Star Tech, e.g. "All our branches are open...").
- **Quick-tool tiles** (Star Tech): Laptop Finder, Raise a Complain, AC Ton Calculator, Servicing Center.
- **Featured Category** icon grid, about 16 tiles.
- **Flash-sale product sets** per category (e.g. "Geyser Flash Sale", "Air Purifier Flash Sale"), each with "Show All" linking to a product-set landing page.
- "Featured Products" carousel or grid.
- Offer/campaign strip with a countdown on the campaign page *(unverified)*.
- Long SEO content block with category deep links ("Best Laptop Shop in Bangladesh", "Best Gaming PC Shop"...).
- Techland/Ryans: new arrivals, top brands strip, popular categories, offer products *(search/unverified)*.

### 3.2 Category / subcategory / brand listing
- Breadcrumb (Home › Laptop).
- **Subcategory quick-link chips** under the title (e.g. All Laptop, OLED Laptop, Gaming Laptop, Premium Ultrabook, Laptop Bag, Accessories, Core i3/i5/i7/i9, Core Ultra 5/7/9, Ryzen 3/5/7/9).
- **Filter sidebar** (off-canvas on mobile through a "Filter" button):
  - Price Range: dual-handle slider with min/max text inputs.
  - Availability: In Stock / Pre Order / Up Coming.
  - Laptop spec groups: Series, Brand, Processor Type, Processor Model, Generation/Series, Display Size (range buckets), Display Type, RAM Size, RAM Type, SSD, Graphics (Integrated / Dedicated 4–24GB), Operating System, Special Features (Backlit KB, Fingerprint, 360°, Touch, Dual Display, Type-C, RJ45).
  - Spec groups are configurable per category (CPU: Generation, Series, Socket, Cores, Threads, Clock Speed, Cache).
- **Toolbar:**
  - Page heading.
  - "Show:" 20/24/48/75/90.
  - "Sort By:" Default, Price Low>High, Price High>Low (Star Tech). Ryans/Techland likely add Name and Newest *(unverified)*.
  - Grid/list toggle (Techland/Ryans, unverified; Star Tech none).
- **Product card:**
  - Discount badge "Save: 5,000৳".
  - Image.
  - Name.
  - 3–5 **key-spec bullets**.
  - Price (cash price) with strikethrough regular price.
  - Status replaces the price when not buyable: "Out Of Stock", "Pre Order", "Up Coming", "To be announced".
  - **Buy Now** (adds to cart).
  - **Add to Compare**.
  - Gift line ("Gift: 1000 Tk Star Tech Gift Voucher").
  - Techland also has **Add to Wish List** *(search)*. Ryans shows special vs regular price *(search)*.
- Pagination: PREV, 1..n, NEXT, plus "Showing 1 to 20 of 554 (28 Pages)".
- SEO article at the bottom ("Buy Laptop and Notebook at best price in Bangladesh") with internal links.
- Brand pages (`/hp-laptop`) reuse the same template.

### 3.3 Search
- Header search box. Server results page uses the same toolbar (Show / Sort) and the same cards.
- Autocomplete dropdown with thumbnail and price as you type (Star Tech has a live AJAX search; standard on all three *(unverified for Techland/Ryans)*).
- Gaps: no filters on the search page (Star Tech), no "did you mean", no category facets.

### 3.4 Product detail
- Breadcrumb.
- **Share:** Messenger, WhatsApp, copy link.
- **Save** (wishlist) and **Add to Compare** in the top-right.
- Gallery: main image plus thumbnails, lightbox/zoom. A campaign badge overlay links to the festival page.
- Title.
- **Info pills:** Price, Regular Price, Status (In Stock / Out Of Stock / Pre Order), Product Code, Brand. Ryans adds Product ID *(search)*.
- **Key Features** list (MPN, Model, Processor, RAM/Storage, Display, Features) with a "View More Info" link that scrolls to the spec section.
- **Free Gift** box (gift voucher value).
- **Star Points** earned (e.g. 225).
- **Payment Options** radio cards:
  - Cash Discount Price ("Online / Cash Payment").
  - EMI: "16,500৳/month, Regular Price 198,000৳, 0% EMI for up to 12 Months".
  - Techland shows an **EMI table per tenure** (3/6/9/12 months) *(search)*.
  - Ryans states that EMI applies to the regular price only *(search)*.
- Quantity stepper (− / input / +), then **Buy Now**. Techland/Ryans have **Add to Cart** (plus Buy Now *(unverified)*).
- Out-of-stock state: the price shows "To be announced" and the button changes to an "Out Of Stock" label. Gap: no "notify me when available".
- Sticky section tabs/anchors: **Specification · Description · Questions (n) · Reviews (n)**.
- **Spec table** grouped into sections: Processor, Chipset, Display, Memory, Storage, Graphics, Keyboard & TouchPad, Camera & Audio, Ports & Slots, Network & Connectivity, Security, Software, Power, Physical Specification, Other Features, Warranty.
- **Description:** rich text with H2/H3 sections, internal links, and a product FAQ ("What is the price of X in Bangladesh?").
- **Questions:**
  - Count.
  - "Ask Question" (login-gated form page).
  - List of Q&A answered by staff.
  - Empty state.
- **Reviews:**
  - Count.
  - "Write a Review" (login-gated; rating plus text).
  - Empty state.
  - Ryans shows "Customer Reviews" *(search)*.
- **Similar Product** sidebar list (image, name, price, old price, Add to Compare).
- Related / recently viewed: Techland "Related Products" *(search)*.
- Disclaimer about price and availability (Ryans).

### 3.5 Compare
- Starts empty: "You have not chosen any products to compare".
- Two **"Search and Select Product"** autocomplete inputs, then "View Comparison".
- A floating **compare drawer/panel** in the header with a count. Items are added from cards and product pages.
- Comparison table (expected): image, name, price, availability, rating, model, brand, summary, spec rows grouped, remove, buy *(unverified)*.
- Gaps: no "highlight differences" toggle seen; limited to 2–3 items.

### 3.6 PC Builder
- **Header actions** (Star Tech):
  - **Add to Cart** (whole build).
  - **Save PC** (to account).
  - **Print**.
  - **Screenshot** (server renders a base64 image).
  - **Get a Quote**.
- **Summary:**
  - "Estimated Wattage (BETA)" in W.
  - Total ৳.
  - Item count.
  - "Hide Unconfigured Components" checkbox.
- **Core Components:** CPU (Required), CPU Cooler, Motherboard (Required), RAM (Required), Storage (Required), Graphics Card, Power Supply, Casing.
- **Peripherals & Others:** Monitor, Casing Cooler, Keyboard, Mouse, Speaker & Home Theater, Headphone, WiFi Adapter/LAN Card, Anti Virus, UPS.
- Each slot has a **Choose** button. Once chosen, the slot shows the selected product, its price, and remove/change controls.
- **Choose page:**
  - Full filter sidebar: price slider, availability, Generation, Series, Socket, Cores, Threads, Clock, Cache.
  - Search box.
  - Sort.
  - Cards with key specs, price/old price and an **Add** button.
  - Compatibility filtering by socket / memory type after the CPU or motherboard is picked (*Star Tech filters through choose links; unverified*).
- Techland:
  - Selected-items counter, total, **PDF download**.
  - A separate builder category page with stock counts.
  - Pickup or delivery messaging *(search)*.
- Ryans: "PC Builder BD – Build Your Dream PC" *(search)*.
- Gaps on all three:
  - No explicit compatibility warnings UI (socket, RAM generation, PSU headroom, GPU length vs case).
  - No shareable build URL.
  - No benchmark or FPS estimate.
  - No community builds.

### 3.7 Laptop Finder (Star Tech only)
- Step wizard. Step 1 is Budget ("Up to 40,000৳ … Up to 800,000৳"). Later steps cover usage, brand, screen and similar *(unverified)*.
- Live "Show Matched Laptops (283)" counter. Prev/Next navigation, then a results list.

### 3.8 Calculators (Star Tech)
- AC Ton (BTU) Calculator: room size goes in, a recommended tonnage comes out, with links to matching ACs.
- Load Calculator: sizes a UPS/IPS or power station from the appliances you list.

### 3.9 Offers / campaigns
- **Offer cards:**
  - Banner.
  - Date range.
  - Channel tag: "All Outlet", "Online", "Mobile App", "Online Shop".
  - Title, short description, "View Details".
- Offer detail page: terms plus the product list.
- **Festival landing** (`/winter-fest`): curated product sets, flash-sale sections, countdown *(unverified)*.
- Product-set page (`/campaign/product_set?id=`): listing template.
- Techland:
  - `/offers/general/*` (e.g. Ryzen PC build offer, upcoming).
  - `/offers/campaigns/*` (Build PC Day).
  - `/offer-products` listing with Add to Cart, wishlist, compare *(search)*.

### 3.10 Cart
- **Mini-cart side drawer** ("YOUR CART") opens from the header and a mobile icon.
- **Cart page, product rows:**
  - Thumbnail.
  - Name (link).
  - Reward Points.
  - Model.
  - Qty stepper.
  - Line total.
  - Unit price ("185,000৳/unit").
  - Remove.
- **"You May Also Like – People frequently buy these with the products on your cart"**: a cross-sell carousel with an Add to Cart button on each item.
- **Order Summary:**
  - "Get Some Extra – Use coupon/voucher/star points".
  - Tabs: **Coupon** | **Gift Voucher**, each with an input and Apply.
  - Sub-Total, Total.
  - **Confirm Order**, which goes to the one-page checkout.
- Empty state: "Oops! Your shopping cart is empty!" plus Continue.

### 3.11 Checkout (Star Tech one-page; also a legacy 6-step flow)
- Legacy steps: 1 Checkout Options (guest/login) → 2 Account & Billing → 3 Delivery Details → 4 Delivery Method → 5 Payment Method → 6 Confirm.
- One-page layout:
  - Notice banner (price-error disclaimer, in Bangla).
  - **Points promo:** "You are earning 225 Star Points / Use star points to pay – Login to Avail".
  - **Shipping & Billing:** First name, Last name, Address, Upazila/Thana, **District** dropdown, Mobile, Email, Comment ("Any special requirement/instruction?"). Guest checkout is allowed.
  - **Payment Method:** **Cash on Delivery**, **Online Payment** (SSLCommerz-style gateway: cards, bKash, Nagad, Rocket, net banking), **POS on Delivery** (card machine at the door). Shows a "We Accept" payment-logo strip.
  - **Delivery Method:**
    - Home Delivery (110৳).
    - **Store Pickup** (0৳) with a branch dropdown: about 12 Dhaka branches/floors.
    - **Request Express** (200৳).
  - **Products** summary (qty × name, points, price).
  - **Order Summary:** Coupon / Gift Voucher apply, Sub-Total, delivery fee, Total.
  - Terms agreement (T&C, Privacy, Refund), then **Confirm Order**.
- Techland payment set: Cash, Visa, Mastercard, AmEx, **bKash, Nagad, Upay, Rocket, Nexus Pay**, Bank Transfer. Surcharge: bKash 1.5%++, Nagad 1.2%++, SSL gateway 2% *(search)*.
- Ryans: online EMI (9 months, minimum 5,000) plus COD/online; status SMS after the order *(search)*.
- **EMI at checkout:** pick bank and tenure. Star Tech lists about 30 banks with online/offline flag, tenures, minimum purchase and conditions (e.g. "Only AMEX card").

### 3.12 Auth
- **Login** (Star Tech): **Phone** + Password, "Forgotten Password?", "Create Your Account". Social login: none seen.
- **Register:** step 1 asks First name, Last name, Email, Telephone, agree to Privacy Policy, then Continue. Later steps are OTP verification and password (multi-step `step=1`).
- Forgot password: reset by phone/email.

### 3.13 Account (login-gated; from URLs and OpenCart conventions)
- Dashboard / profile edit.
- **Orders**: history, detail, invoice, status timeline (Ryans: placed → confirmed → courier/pickup → completed + SMS).
- **Saved PCs** (`/account/save_pc`).
- **Wishlist** ("Save").
- **Star Points** balance and history.
- Addresses.
- Change password.
- My questions / my reviews.
- Quotes (PC builder "Get a Quote").
- Newsletter preference.
- Ryans: order status dashboard *(search)*.

### 3.14 Store locator / contact
- Contact card: hotline 16793 / 09678002003, corporate & complaint email.
- CTAs: "Raise a Complaint" (external portal) and "Request Service" (service-center site).
- **"Our Sales Outlet" city search** ("What's Your City?").
- Branch cards:
  - Name, address.
  - **Department phone numbers** (Desktop / Laptop / Accessories & TV / Corporate Deal).
  - Hours ("10 AM – 9 PM, Friday Off").
  - **Get Direction** (Google Maps).
- Ryans: a separate page per branch, `/page/branches/<slug>` *(search)*.

### 3.15 Brands index
- "Find Your Favorite Brand". A–Z jump index (0–9, A…Z), then grouped brand links. Each brand goes to a brand page.

### 3.16 Blog
- Featured Categories with article counts: Best Products, Comparisons, Buying Guides, Tech Trends.
- Feature Articles cards: category tag, date, **read-time**, title, excerpt, Read More.
- Category pages and article pages (with product links). Ryans has blog categories including buying_guide *(search)*.

### 3.17 Info / policy pages
- EMI Terms: a per-bank table.
- Online Delivery: zones, fees, times.
- Privacy, Terms & Conditions/Warranty, Refund & Return, Star Point Policy.
- About, Career, Affiliate Program.
- Ryans adds FAQ and Order Procedure. Techland adds Payment Terms.

---

## 4. Global elements

- **Top/announcement:**
  - Campaign banner strip.
  - News ticker (Star Tech).
  - Hotline in the header and footer.
- **Header:**
  - Logo, large search with autocomplete.
  - Icon links with labels and sub-labels: Offers ("Latest Offers"), Campaign ("Special Deals"), **PC Builder** (prominent button), Compare (count), Wishlist (Techland, with count), Account (Register / Login), Cart (count, drawer).
- **Navigation:** horizontal mega menu, category → subcategory → brands / "Show All", plus embedded tool links. Ryans/Techland use a vertical category menu *(unverified)*.
- **Floating:**
  - Compare panel (count, slides in).
  - Cart drawer.
  - WhatsApp channel/link, Messenger chat *(Star Tech: WhatsApp channel in the footer; floating chat unverified)*.
  - Back-to-top.
- **Mobile:**
  - Hamburger opens an off-canvas category menu.
  - Search icon.
  - Fixed bottom bar with Offers, Cart, Compare, Account, PC Builder (`m-cart` element in Star Tech).
  - Filter button opens an off-canvas sidebar.
- **Footer (Star Tech):**
  - **Support:** hotline card (9 AM–8 PM, 16793) and Store Locator card.
  - **About Us** links: Affiliate Program, EMI Terms, About Us, Online Delivery, Privacy Policy, Terms and Conditions, Refund and Return Policy, Star Point Policy, Career, Blog, Contact Us, Brands.
  - **Stay Connected:** company name, head office address, email.
  - **App download:** Google Play and App Store.
  - **Social:** WhatsApp channel, Facebook, YouTube, Instagram.
  - Copyright.
  - Payment-methods sprite.
- **Newsletter:** not seen on Star Tech. Possibly on Techland/Ryans *(unverified)*.
- **App:** Star Tech has native iOS and Android apps. App-only offers include free delivery from app orders.

---

## 5. Unique features and gaps / opportunities

### Unique to one site
- **Star Tech:**
  - Laptop Finder wizard.
  - AC Ton and Load calculators.
  - PC builder screenshot, print and quote, plus a wattage estimate.
  - Saved PCs.
  - Star Points loyalty (earn and redeem at checkout).
  - Bundled gift vouchers.
  - POS-on-delivery.
  - Express delivery option.
  - Store pickup with a branch selector.
  - Department-level branch phone numbers.
  - Complaint portal.
  - Affiliate program.
  - App-only offers.
  - Offer channel tags (Online / Outlet / App).
  - Blog read-time and categories.
  - A–Z brand index.
  - Cart cross-sell ("frequently bought").
- **Techland:**
  - Payment terms with MFS surcharge %.
  - EMI table per tenure on the product page.
  - PC builder PDF export.
  - "Build PC Day" campaigns.
  - Wishlist counter in the header.
  - Extensive prebuilt "custom PC builds" catalog.
- **Ryans:**
  - Per-branch pages.
  - Documented order-status timeline with SMS.
  - FAQ and Order Procedure pages.
  - Strong corporate quotation / bulk purchase support.
  - Own-brand servers/PCs.
  - 24/7 contact center.
  - "Quick Overview" block.

### Gaps / opportunities for our site
1. **Listing UX:**
   - Instant (AJAX) filtering with URL state and applied-filter chips plus "clear all".
   - Collapsible, searchable filter groups with result counts per option.
   - More sort options: newest, popularity, rating, discount %.
   - Grid/list toggle.
   - Infinite scroll or "load more" while keeping SEO pagination.
   - Stock and "delivery by" shown on cards.
   - Quick view.
2. **Search:**
   - Typo-tolerant, spec-aware search (e.g. "16gb ddr5 laptop under 1 lakh").
   - Category facets on the search page.
   - Recent and trending searches.
   - Bangla/phonetic support.
3. **PC Builder 2.0:**
   - Real compatibility engine: socket, chipset, RAM gen/speed, PSU wattage headroom, GPU length / cooler height vs case, M.2 slots.
   - Inline warnings and suggestions.
   - Shareable build URL and public build gallery.
   - Budget presets and "auto-build for ৳X".
   - Wattage graph.
   - Price-drop alerts on a saved build.
   - Export as PDF/image.
   - Request a quote, or add the build to cart with optional assembly.
4. **Compare:**
   - Up to 4 items, "highlight differences", sticky header, add from a search inside the page.
   - Compare across PC builds.
5. **Product page:**
   - Notify-me for out-of-stock, pre-order and upcoming items.
   - Price history / price-drop alert.
   - Interactive EMI calculator (bank × tenure), with cash vs EMI shown clearly.
   - Delivery ETA by district.
   - Verified-buyer reviews with photos.
   - Q&A with upvotes.
   - "Frequently bought together" bundles.
   - Recently viewed.
   - Sticky add-to-cart bar on mobile.
   - Warranty details surfaced (duration, service center).
   - Video embed.
   - Stock per branch ("available at 5 stores").
6. **Cart/checkout:**
   - Upfront delivery-fee estimate in the cart.
   - Address book with Division → District → Upazila cascading selects.
   - Saved payment.
   - Transparent per-method surcharges (bKash, Nagad, Rocket, Upay, cards, net banking).
   - EMI bank/tenure picker.
   - Corporate invoice / BIN / VAT fields.
   - Gift options.
   - Points redemption slider.
   - Bilingual notices.
   - Order-confirmation page with timeline.
7. **Order tracking without login** (order ID + phone), with a status timeline and courier link. None of the three clearly offers this.
8. **Account:**
   - One dashboard for orders, invoices (PDF), warranty/service tickets (RMA), saved builds, wishlist with price alerts, points, addresses, quotes (B2B), reviews/questions.
   - OTP login by phone plus Google login.
9. **B2B / corporate portal:** request-for-quote cart, bulk pricing, PDF quotations, tracking for repeat procurement.
10. **Support:**
    - Integrated warranty claim / service request, complaint form, live chat + WhatsApp, FAQ search.
    - Store locator with map, open-now status, and stock-at-store.
11. **Content:** buying guides linked to filtered listings, comparisons, "best under ৳X" pages generated from data.
12. **Performance and accessibility:**
    - Fast, mobile-first pages, lighter mega menus.
    - Full Bangla/English language toggle.
    - Dark mode.
    - Accessible forms.
    - Bot protection that doesn't block link previews or SEO crawlers.
