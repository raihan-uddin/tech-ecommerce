# 12. Home page, campaign pages and Google (হোম পেজ, ক্যাম্পেইন ও Google)

[এই পেজটি বাংলায় পড়ুন](bn/12-home-google.md)

The Owner, the Manager, Content & SEO and Developer / our support can save on these pages. Everything you save is on the shop within a minute. There is no draft, except where this page says so.

Some boxes ask for a **handle**. That is the last part of the address on the shop: for `/poe-switch-8-port` it is `poe-switch-8-port`.

Fill in both languages, English and Bangla.

## Home banners

Where: **Home banners**. There are three groups: **Hero slides** (the big slider at the top, up to 4), **Side banners** (2) and **Promo banners** (3, only on tablet and computer).

1. Press **Edit these banners** in the group. The banners that are on the shop now appear, ready to change.
2. Change the texts. Under **Category (handle)**, fill in where the banner leads. The photo and the "from" price come from that category.
3. Do you want your own photo? Use WebP, at most 2 MB. A smaller file is better: a heavy photo makes the home page slow on phones.

   ![The form of a side banner: texts and the place for a photo](img/12-banner-en.webp)

4. Put the banners in order with **Move up** and **Move down**. To hide a banner, switch off **Shown**.
5. Should it appear only for some days? Fill in **Show from** and **Show until**. It can take up to 11 minutes after that time.
6. Press **Save**. Look at the home page, on a phone too.

- To go back to the shop's own banners, press **Use the built-in banners** and then **Save**. Your own banners in that group are then gone.
- Do not type a delivery charge as a number. Write `{{delivery.insideDhaka}}` or `{{delivery.outsideDhaka}}`: the shop fills in the charge of today.
- Write only offers that are true.
- Leave **Who sees it** on **Everyone**. Leave version B empty, unless we agreed on a test with you.

## Shop by need

Where: **Shop by need**. These are up to 5 tiles on the home page, such as "Record every camera".

1. Press **Edit these tiles**.
2. For each tile, choose a **Category** and write a **Title** and a **Short line**. The photo comes from the category.
3. Press **Save**.

**Reset to defaults** brings the shop's own tiles back. If you remove all tiles, the whole section disappears from the home page.

## Campaign pages

Where: **Campaign pages**. A campaign page is a page for a season or an event, for example `/campaign/eid-2027`. A home banner can lead to it.

**A campaign page does not change any price.** For a lower price, first make a sale: see [chapter 5](05-flash-deals.md).

1. Press **Add a campaign**.
2. Fill in the **Address**: small English letters and numbers with hyphens, for example `eid-2027`.
3. Fill in the start and the end, in Dhaka time.
4. Write the **Title** in both languages. Intro and terms are optional.
5. Choose the products: a **Category (handle)**, or the handles of products, one per line, or both. The page shows at most 48 products.

   ![The form of a campaign page: address, dates, texts and products](img/12-campaign-en.webp)

6. Switch on **Published** when the page is ready. As long as it is off, it is a draft.
7. Press **Save**. Open the page and check the prices.

The start and the end can take about 10 minutes to show. Somebody who has the address can open a published page before its start too.

A live campaign is also on the offers page. After the end, the page stays and says that the campaign is over.

## Comparisons

Where: **Comparisons**. A page that compares two products, "X vs Y".

1. Fill in the handles of the two products.
2. Write a short **Verdict** in English and in Bangla. Fill in **Author** with the name that customers may see, never an email address.
3. If you like, add good points, bad points and "Best for". Write only what is true and what you can show.
4. Switch on **Published** and press **Add comparison**.

The list shows the status: **Draft**, **On the shop**, or **Product not on sale**. Customers see the page only when it is published and both products are on sale.

## SEO Center: what Google sees

Where: **SEO Center**. You do not need this page every day. Look at it once a week.

**Issues to fix** shows which pages need work. The report runs every night. To run it now, press **Run audit**. Open a row to go to the page. Begin with these:

| What it says | What to do |
|---|---|
| Hidden from Google by mistake | Open the product and correct the reason that is shown |
| Duplicate titles | Give each product its own name or title |
| Missing meta description | Write one or two sentences about the product or category, in its card for Google |
| Images without saved alt text | Write what is in the photo |

**Indexing** shows for each product whether Google may list it, and why not. A product is hidden when it has no photo, when its own text is not approved, or when **Hide from Google** is on. A category without products is hidden too. The Bangla page of a product is hidden until its text is translated.

Leave these cards alone, unless we agreed on it with you:

- **Title and meta templates:** one change here changes the titles of many pages at once. Only pages with their own text for Google keep it.
- **Crawlers (robots.txt):** leave everything under **Search and AI answers** on. Each switch you turn off takes the shop out of that service, for example Google or Bing.
- **Search engines:** the codes for Google and Bing.

"Not connected" beside a number means that the shop does not get these numbers from Google yet. It is not a fault.
