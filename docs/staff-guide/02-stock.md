# 2. The stock routine (স্টক)

[এই পেজটি বাংলায় পড়ুন](bn/02-stock.md)

Do you take part in the trial of the new admin? The stock of one product is in [chapter 13](13-new-admin.md#stock). Everything else on this page stays in the old admin.

The shop shows three stock states: **In stock**, **Low stock** and **Out of stock**. Customers can press **Notify me** on an out of stock product, and **Request this product** if you do not carry it. If you know when a sold out product comes back, the shop can show the date (see "Goods on the way" below).

## Weekly (or after any delivery of goods): the stock count

Where: **Inventory → Stock count**. Only Owner, Manager and Warehouse / Stock can open this page.

1. Press the button to **download the count sheet**. It is a CSV file with every product, its SKU and the stock the system believes.

   ![The Stock count page with the download and upload buttons](img/02-stock-count-en.webp)

2. Open it in Excel. Type the number you really count on the shelf in the count column. Change only the count column and only rows you counted. **Do not count order parcels that are already packed.** They are already taken off the stock.
3. Save as **CSV** (File → Save As → CSV). Not `.xlsx`.
4. Upload the file on the Stock count page.
5. **Read the preview.** It shows every change as old number, new number and difference. Check the big differences against the shelf. Rows with a problem (wrong SKU, a letter instead of a number, a negative number, more than 1,000,000) are named, and are not applied. If two stock locations have the same name, use the location's ID in the location column (the downloaded sheet already does), or give them different names.

   ![The preview with the number now, the counted number and the difference](img/02-stock-preview-en.webp)

6. If the preview is right, **apply** it and confirm. Nothing changes before this step.
7. Check two products on the shop: the badge should match.

When a product goes from 0 to more than 0, customers who pressed **Notify me** get an email.

## One product

Where: **Inventory → Stock by location**. It shows how many of each product are at each showroom or warehouse. For a few products this is quicker than a CSV. Owner, Manager and Warehouse / Stock can change the numbers. All other roles except Writer can look.

1. Search the product by name or SKU.
2. Press the number under the right location.
3. Type the number that is really on the shelf and press **Save**.

- "Reserved" under a number means: these units belong to orders that are not packed yet. Count them too, they are still on your shelf.
- **Do not count order parcels that are already packed.** They are already taken off the stock.
- Tick **Low, out or to reorder** to see only the products that need attention.
- Does it say "The stock changed meanwhile"? Somebody packed or changed it just now. Check your number and save again.
- A location marked "Not sold in the shop" does not count for the shop.

## Move stock to another location

1. Open **Inventory → Stock by location** and find the product.
2. Press **Transfer**.
3. Choose **From** and **To**, type the **Quantity** and press **Transfer stock**.

You can move only units that are not reserved for orders. Staff who belong to one location can send from their own location only. Do it in the system when the goods really leave, because they count at the new location at once. If that location says "Not sold in the shop", customers can no longer buy them.

## Goods on the way

Where: on the product page, the card **Expected restocks**.

1. Press **Add expected restock**.
2. Fill in the quantity and the expected date. Supplier and note are optional. Press **Save**.
3. While the product is sold out, the shop shows "Expected around" with this date. Customers see only the date. After that day the shop no longer shows it.
4. The goods are here: press **Receive**, choose the location, type how many really came and press **Receive**, then **Add to stock**. Did only a part come? Add a new expected restock for the rest.
5. The date changes: press **Edit**. They do not come: press **Cancel**.

Do not count these goods in by hand as well. **Receive** already adds them to the stock.

## When to order again

On the product page, the card **Reorder points**: type a number for a location, or for all locations together. Then press **Save reorder points**. When only that many are left to sell, the product shows **Reorder** on the page **Stock by location**. Customers do not see this.

## Settings that affect stock states

Under **Settings → Business & legal → Stock**:

- **Low stock**: the number from which the shop says "In stock". Below it, customers see "Only 3 left". One product needs another number? Set it on the product page, in the card **Low stock level**.
- The **Notify me** and **Request this product** switches. If you turn Notify me off, price alerts stop too.
- What the shop does with sold out products: show them last, in the normal order, or hide them from the category and brand pages.

Only the Owner can change these settings.

## Products you no longer get

On the product page, the card **Discontinued by the maker** marks a product the maker no longer makes. You keep selling it while you have stock. The shop says that it is a discontinued model, and **Notify me** disappears when it is sold out. You can choose the newer model as **Successor product**.

## Never delete a stock location

Your showrooms and warehouses are in **Settings → Locations & Shipping**. **Never delete one. Ask us first**, also when you closed or moved it. The delivery options of the shop belong to a location. Without them, customers cannot order.

## Things to know

- Stock is the shop's own number. It does not come from any other program.
- The count in the sheet replaces the system number. If an order comes in between downloading and uploading the sheet, count again for those products.
- Every stock change is in the Activity log.
