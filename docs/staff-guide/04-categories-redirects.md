# 4. Categories, brand pages and redirects (ক্যাটাগরি)

## Categories

Where: **Products → Categories**. Open a category. This is Medusa's own tree: you can nest categories, drag to reorder, and hide one.

On a category's page you will also see our cards:

- **Content:** the intro and the text shown with the category on the shop.
- **Filters** (facets): which spec filters (for example Resolution) the shop shows for this category.
- **Brand pages for Google:** see below.

Save each card after you change it. `[screenshot]`

## Brand pages for Google (filter pages)

These are pages such as `/cctv-camera/dahua`: a category plus one brand, with their own intro, built so people searching Google for "Dahua CCTV camera" can land on them.

1. Open the category, find **Brand pages for Google**.
2. Add a page: pick the brand and write a short intro in English and in Bangla (your own words).
3. Save. The page opens on the shop. Pages not on this list are not shown to Google.
4. Deleting a page sends its old address to the category page automatically (a redirect is added).

A shop with no pages here starts with none: add them over time.

## Brands

**Products → Brands.** Add or edit a brand and its name. If you change a brand's address (handle), the old address redirects to the new one by itself.

## Redirects

Where: **Redirects**. Use it when a page address changed and old links (Google, WhatsApp, old printouts) should still work.

1. Type the **Old path** and the **New path**. Paths start with `/` and have no domain (`/old-page` to `/new-page`).
2. Press **Add redirect**. It reaches the shop within a minute.
3. The same rule covers the Bangla address (`/bn/...`).
4. Delete a redirect when it is no longer needed. The old address then shows "page not found".

**A page that is gone for good.** If a product or page was removed and has no replacement, choose **Gone for good (410)** in "What happens" and leave out the new path. Visitors and Google then see "this page has been removed" with a link to the home page, and Google drops the address sooner than with "page not found". If the address is used by a published page again, the "gone" rule is removed by itself.

**Many at once (CSV).** In **Import from a CSV file**, choose a file or paste lines like `/old-page,/new-page` (old path, new path, type). Leave the type out for 301; for a page that is gone write `/removed-page,,410`. Press **Check the file** first: it lists every line it will refuse and why (a path that already has a redirect, a loop, a language prefix like `/bn`, a wrong path), and saves nothing. Then **Import the good lines**. At most 2000 lines at a time. Every saved line is in the Activity log.

**Pages visitors could not find.** At the bottom of the Redirects page is a list of the addresses that showed "page not found" in the last 90 days, most asked first, with how many times, the last day, which site linked to it, and a **suggested page**: the closest category or product by name. Check the suggestion, then press **Create 301** to send visitors there, **Gone (410)** if the page is removed for good, or **Hide** to take a junk address off the list (a robot probing for `/wp-login`, for example). Only the address and the linking site are recorded, nothing about the visitor. A page that already has a redirect is not listed.

Many redirects are added for you (for example when a product, brand or page address changes). Look at the list before adding one.
