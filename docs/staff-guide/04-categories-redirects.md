# 4. Categories, brands and redirects (ক্যাটাগরি)

[এই পেজটি বাংলায় পড়ুন](bn/04-categories-redirects.md)

Who can do this: the Owner, the Manager and Developer / our support can change everything here. Content & SEO can change category texts, filter pages and redirects, but cannot create categories or brands.

Changes on this page reach the shop within minutes. There is no draft, so read your text once more before you save.

## Create a category

1. **Products → Categories → Create**.
2. Fill in **Title** in English. Leave **Handle** empty: the address is made from the title.
3. Is the category not ready yet? Set **Status** to **Inactive**. Customers then do not see it.
4. Press **Continue**. Drag the category to its place in the tree. Drop it under another category to make it a sub-category.
5. Press **Save**. The page of the category opens.

   ![The page of the new category](img/04-category.webp)

To change the order later: **Categories → Edit ranking**.

## Move, hide or delete a category

- **Move it or change its address:** the old addresses lead to the new ones by themselves.
- **Hide it:** press **Edit** in the menu of the first box and set **Status** to **Inactive**. The category and everything under it then leave the shop. The old address shows "page not found" until you make it active again.
- **Delete it:** do not delete a category that customers know. If you must, move its products to another category first. After deleting, add a redirect from the old address (see below). A category with sub-categories cannot be deleted.
- **"This address is a page of the shop itself" or "A product already has this address":** a main category cannot have such an address, for example `warranty`. Type another one in **Handle**.

## Fill in a category

Open the category. Save each card after you change it.

- **Category page text:** the Bangla name, the tile on the home page, the icon, the menu group, the intro, the text under the products, questions and answers, and the texts for Google. Fill in both languages. A language you leave empty shows nothing in that language. Only the Bangla name is different: without it, the Bangla site shows the English name.
- **Filters:** which filters customers see beside the products, for example Resolution. Filters for brand, price and stock are always there. Content & SEO cannot change this card.
- **Products in this category:** a count only. Drafts are counted too.
- **Filter pages for Google:** see below.

## Filter pages for Google

A filter page is a page for one category and one brand, or for one category and one filter value. Examples: `/cctv-camera/dahua` and `/cctv-camera/4mp`. People who search Google for "Dahua CCTV camera" can land on it. Google is asked not to list any other filter.

1. Open the category and find the card **Filter pages for Google**.
2. Choose **A brand** or **A filter value**, and then which one.
3. Write a short text in **Text under the heading**, in English and in Bangla. Use your own words. **Add page** stays grey until both are filled in.

   ![The card Filter pages for Google with a brand and the two texts](img/04-filter-page-en.webp)

4. Leave the other boxes empty if you like: the shop then writes the title itself.
5. Press **Add page**.

**Show to Google** off = customers can still open the page, but Google is asked not to list it. If you delete the page, its address leads to the category from then on.

## Brands

Where: **Products → Brands**.

1. Press **New brand**. Fill in **Name**. The web address is filled in for you.
2. Add a logo and a description if you have them. Press **Save**.
3. For the longer text of the brand page, press **Page text** beside the brand.

- Switch off **Show on the website** to hide a brand.
- Only a brand without products can be deleted.
- If you change the address of a brand, the old address leads to the new one by itself.

## Redirects

Where: **Redirects**. A redirect sends an old page address to a new one, so that old links from Google, WhatsApp or a printed paper still work.

The shop adds many redirects by itself, for example when you change the address of a product, a brand or a category. Look in the list first.

**Open the old address on the shop before you add anything.** If the page still works, do not add a redirect and do not choose **Gone for good (410)**: customers would lose the page at once.

1. Fill in **Old path** and **New path**. A path starts with `/` and has no domain: `/old-page` and `/new-page`.
2. Press **Add redirect**. It works on the shop within a minute.

One redirect is enough for both languages: do not add `/bn` yourself.

**Is the page gone for good, without a new one?** Choose **Gone for good (410)** under **What happens**. Visitors then read that the page has been removed, and Google forgets the address sooner.

If you delete a redirect, the old address shows "page not found" again.

### Many redirects at once

1. Under **Import from a CSV file**, choose a file or paste the lines. One redirect per line, at most 2000 lines:
   - `/old-page,/new-page` for a page that moved
   - `/removed-page,,410` for a page that is gone for good
2. Press **Check the file**. Nothing is saved yet. The admin shows which lines it refuses, and why. Check yourself that no old address in the file still works on the shop.
3. Correct the refused lines. Then press **Import the good lines**.

### Pages visitors could not find

At the bottom of the page is a list of addresses that showed "page not found" in the last 90 days, the most asked first. Look at it once a week. For each address:

- **Create 301** sends visitors to the suggested page. Check the suggestion first: it is only the closest name.
- **Gone (410)** is for a page that was removed for good.
- **Hide** takes a junk address off the list, for example `/wp-login`.
