# SEO weekly check

A 20–30 minute routine for the owner (or the staff member who handles SEO), once a week per live shop, plus a few extra checks in the first month. It follows the post-launch plan in `docs/seo-research.md` §7.4–7.7 (issue 562). Nothing here needs code or a server login.

**You need:** the shop's Search Console property (domain property, verified), Bing Webmaster Tools (import the site from Search Console once), and an admin account with Content & SEO rights.

Write the numbers into the shop's SEO log (a sheet or the issue for the current month: #565, #568, #571) each week, so a trend shows.

## 1. Search Console: sitemaps (2 min)
Search Console → **Indexing → Sitemaps**.
- Both `sitemap.xml` and `sitemaps/bn.xml` are listed with status **Success** and a recent "Last read".
- Not listed: add them (type `sitemap.xml`, Submit; then `sitemaps/bn.xml`).
- **Couldn't fetch** or **Has errors**: open `https://<domain>/sitemap.xml` in a private window. If it does not open, the shop or its tunnel is down: see `incident.md`. If it opens, wait a day and re-submit.
- "Discovered URLs" should be close to the number of products **In search** in admin → **SEO Center → Indexing** plus the category, brand and info pages. A big gap: note it and tell the developer.

## 2. Search Console: page indexing (10 min)
**Indexing → Pages**. Note **Indexed** and **Not indexed**. Then go through the reasons under "Why pages aren't indexed":

| Reason | What it usually means here | What to do |
|---|---|---|
| Excluded by ‘noindex’ tag | Products without a photo or approved text, filtered lists, search, cart, account. Expected. | Compare with SEO Center → Indexing → **Hidden from search**. Fix products worth selling (add the photo, approve the text). |
| Not found (404) | An old address, a deleted product or a typo in a link. | Open the URL. If a page moved, add a **Redirect** (admin → Redirects) to the new address. Old addresses from the previous site need one too. |
| Page with redirect | An old address that already redirects. Expected. | Nothing. |
| Alternate page with proper canonical tag | Sorted versions of a list (`?sort=`), which point to the unsorted page. Expected. | Nothing. |
| Duplicate without user-selected canonical | Two pages with near-identical text. | Note both URLs and tell the developer. |
| Crawled – currently not indexed | Google saw the page and did not think it worth indexing (thin or similar text). | Watch the trend. Rising: improve the text of the top products in that list (unique intro, key specs, FAQ). |
| Discovered – currently not indexed | Google knows the URL but has not fetched it yet. | Normal for a new shop. Still rising after 4 weeks: tell the developer (crawl budget or speed). |
| Server error (5xx) | The shop was down or slow when Google came. | Any at all: check uptime and tell the developer. |
| Blocked by robots.txt | Only `/api/` is blocked on the live shop. | Anything else listed: tell the developer at once (staging rules may have leaked). |

For any reason you fixed, open it and click **Validate fix**.

## 3. Search Console: enhancements and shopping (5 min)
- **Shopping → Product snippets** and **Merchant listings**: errors and warnings. Typical: missing price (a "call for price" product: expected), missing image (product without a photo: it is noindex anyway), invalid price or availability (tell the developer).
- **Experience → Core Web Vitals**, mobile and desktop: any URL group in **Poor**? Note the group and tell the developer. Needs traffic before it shows data.
- **Security & Manual actions**: both must say "No issues detected". Anything else is urgent: tell the developer the same day.

## 4. Search Console: performance (5 min)
**Performance → Search results**, last 7 days compared with the previous 7 (Date → Compare).
- Note total clicks, impressions and average position.
- Filter **Query → doesn't contain** the shop's name: that is non-branded traffic, the number that should grow week by week.
- Sort **Queries** by impressions and look for pages at **position 8–20**: they are the best ones to improve (better intro, FAQ, links from related products and categories). Add the top 5 to the month's list.

## 5. Bing Webmaster Tools (3 min)
- **Sitemaps**: both sitemaps processed without errors.
- **IndexNow**: URLs received in the last days. Zero while products changed: open admin → **SEO Center**; the IndexNow line must say **On** and the last answer **accepted**. "Off" means the server has no IndexNow key (developer task, `infra/README.md` "IndexNow"); "answer 403" means the key file is not reachable.
- **AI Performance** (when available): which pages Copilot cites. Note them.

## 6. Admin: SEO Center and products (5 min)
- **SEO Center → IndexNow**: the count for today is above zero on a day with price or stock changes, and the last answer is **accepted**.
- **SEO Center → Indexing**: note **In search** and **Hidden from search**. Work through the reasons, best sellers first:
  - **No photo**: add photos (the product becomes indexable on its own).
  - **Own text not approved** / **Text not checked**: review and approve the product text.
  - **Hidden by staff**: on purpose; check it is still wanted.
  - **Draft**: publish it when it is ready to sell.
- **Products overview → Missing SEO** and **Missing description**: fill the top sellers first.

## First 30 days: also daily (2 min)
- Search Console → **Pages**: the "Crawled – currently not indexed" and "Discovered – currently not indexed" counts. Write them down; they should level off, not keep rising.
- Search Console → **Merchant listings**: new errors.
- Launch day only: admin → **SEO Center → Submit all pages** once (after the shop is unlocked and the sitemaps are submitted).

## Monthly (in the last week of the month)
- Refresh the price-list pages' text if prices moved a lot; review one guide.
- Write the month's report in the issue for that month (#565 day 30, #568 day 60, #571 day 90) with the numbers from the log and the KPI table in `docs/seo-research.md` §7.7 (indexed / submitted ≥ 70 %, valid merchant listings ≥ 95 % of in-stock products, non-branded clicks growing, queries in the top 10, mobile Core Web Vitals pass rate).
- Day 90: the Bangla decision (full `/bn` product pages or not) from the Bangla query impressions; record it in `docs/HANDOFF.md`.

## When to call the developer
Server errors (5xx), anything blocked by robots.txt other than `/api/`, a manual action or security issue, sitemaps that cannot be fetched for more than a day, IndexNow off or refused on production, or indexed pages falling two weeks in a row.
