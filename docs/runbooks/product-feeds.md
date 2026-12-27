# Product feeds: Google Merchant Center and Meta catalogue

Source: `apps/storefront/src/lib/feeds.ts`, `apps/storefront/src/app/feeds/[file]/route.ts`, epic #501 (issues #504, #507, #510).

Every installation publishes two product lists that Google and Meta read on their own schedule:

| For | Address | Format |
|---|---|---|
| Google Merchant Center (free listings in Google Shopping and Images) | `https://<shop domain>/feeds/google.xml` | XML (RSS 2.0) |
| Meta Commerce Manager (Facebook and Instagram shop, catalogue ads) | `https://<shop domain>/feeds/meta.csv` | CSV |

Nothing is set per client in code: the shop's domain, name, products, prices and categories come from the installation.

## What is in the feed

A product is listed only when the shop can describe it honestly. It needs all of these:
- **published**, with a **photo** and checked copy (the same rule as the product sitemap: a "noindex" product is left out);
- a **price** (call-for-price products are left out) and a description;
- a known stock state;
- **one variant sold by the piece.** Products with several variants and cables sold by the metre are **not listed yet**.

Each item carries: id (the product id, never changes), title, description, link to the product page, main photo plus up to 10 more, price in BDT, sale price (only while the product page shows a previous price), availability, condition `new`, brand, MPN (the model number), GTIN (only when a real barcode number is stored as product metadata `gtin`), Google product category, product type (the shop's breadcrumb, e.g. `CCTV Camera > IP Camera`) and the key specs.

**Availability is the real stock state:** in stock or low stock = `in stock`, out of stock = `out of stock`. Until the stock count is loaded the availability in the feed is wrong: a shop with stock tracking off shows every product in stock, one with it on shows every product out of stock. Do not submit the feed before the count.

**Freshness:** the feeds use the same cache as the category pages and sitemaps. A price or stock change in the admin refreshes them, and they are read again at least every 10 minutes. Browsers and Cloudflare do not keep a copy of the feed files. Google and Meta only see the change at their next fetch (set it to daily below).

**Length limits** (Google's product data specification): the title is cut at 150 characters, the description at 5,000, the brand at 70, the product type at 750 and a spec value at 1,000; at most 10 extra photos and 100 specs are listed. A model number longer than 70 characters is not sent as the MPN, and a photo address longer than 2,000 characters is left out: a shortened code or address would be a wrong one. A product whose model number was too long does not say `identifier_exists: no`: the code exists, it is only too long to send.

If the backend is down the feed answers **503 "Feed temporarily unavailable"** instead of an empty list, so Google and Meta keep the products they have and try again later.

## Before you start
1. The shop must be **open to the public**. While Cloudflare's pre-launch lock is on, Google and Meta get a login page instead of the feed. Check from a private browser window: `https://<shop domain>/feeds/google.xml` must show the product list.
2. Fill **Settings → Business & legal** in the admin (address, phone, delivery fees). Merchant Center asks for the same details and they must match the shop.
3. Use the **client's own** Google and Meta accounts (the client owns them; we get access as users).

## Google Merchant Center (step by step)
Menu names in Merchant Center change from time to time. If a name differs, look for the closest one.

1. Go to **merchants.google.com** and sign in with the client's Google account (the one that owns Search Console for the shop is easiest).
2. Create the business: shop name exactly as on the shop and the signboard, country **Bangladesh**, the shop's website.
3. **Business info:** address and phone, the same as on the shop's Contact page.
4. **Website:** verify and claim the website. With Search Console already verified on the same Google account, pick that option; it takes one click.
5. **Shipping:** Settings → Shipping and returns → add a shipping service for **Bangladesh**, currency **BDT**. Add two rates that match the admin's delivery fees: inside Dhaka and outside Dhaka (by region), and the free-delivery amount if it is on. Delivery time: the same days the Delivery page promises.
6. **Returns:** add the return policy and link the shop's terms or warranty page (`/terms`, `/warranty`).
7. **Add the feed:** Products → **Add products** (or Settings → **Data sources**) → **Add products from a file** → **Enter a link to your file**. Paste `https://<shop domain>/feeds/google.xml`. Country of sale **Bangladesh**, language **English**, fetch **daily** (pick a night hour, Dhaka time).
8. Press **Fetch now** once. After a few minutes open **Products → Needs attention / Diagnostics**. Write down the number of valid products and the top 3 problems.
9. **Free listings:** look under **Growth → Manage programs** (or "Free listings" on the overview). Bangladesh is a beta country, so free listings may not be offered. Record what you see (offered, not offered, or waiting) in `docs/HANDOFF.md` and on issue #507.
10. Link **Search Console** and **Google Analytics 4** (Settings → Linked accounts) so the Shopping reports show there too.

Even without free listings the link is worth keeping: Search Console's Shopping reports use it, and it checks that prices and stock on the pages match.

## Meta Commerce Manager (step by step)
1. Go to **business.facebook.com/commerce** with the client's Meta business account and open (or create) the shop's **catalogue** (type: e-commerce / online products).
2. Catalogue → **Data sources** → **Add items** → **Data feed** → **Use a URL** (scheduled feed).
3. Paste `https://<shop domain>/feeds/meta.csv`. Repeat: **daily**, at a night hour. Currency **BDT**.
4. Save and wait for the first upload. Open **Catalogue → Issues** and write down any errors.
5. If the Meta pixel is set up for the shop (#546), connect it to the catalogue under **Events** so product views match catalogue items.

## Google product categories
Each category in the admin can carry its Google category number as metadata `google_product_category` (Products → Categories → a category → **Metadata**). A product uses its sub-category's number, or else its main category's. With none, Google picks a category itself; that is allowed.

The catalogue import fills the numbers from `clients/<id>/import/categories.csv` (column `google_product_category`) on new categories and on categories that do not have one; a number set in the admin is never overwritten. On a shop that is **already live** do not re-import the catalogue just for this (it would undo staff price changes, see [catalogue-reimport.md](catalogue-reimport.md)): set the metadata in the admin instead, at least on the main categories. The numbers come from Google's list (`taxonomy-with-ids.en-US.txt`, version 2021-09-21), for example 362 Surveillance Cameras, 390 Digital Video Recorders, 2455 Hubs & Switches, 1350 Bridges & Routers.

## Check it
- `curl -sI https://<shop domain>/feeds/google.xml` → `200`, `content-type: application/xml`.
- Pick 3 products from the feed and open their links: price, sale price and "in stock / out of stock" must equal the page.
- A product missing from the feed: check the list in "What is in the feed" (photo, noindex, call for price, several variants, sold by the metre).
