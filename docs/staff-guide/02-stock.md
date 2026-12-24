# 2. The stock routine (স্টক)

The shop shows three stock states: **In stock**, **Low stock** and **Out of stock**. Customers can press **Notify me** on an out of stock product, and **Request this product** if you do not carry it. There is no "expected" date at launch.

## Weekly (or after any delivery of goods): the stock count

Where: **Inventory → Stock count**. You need the permission to edit stock.

1. Press the button to **download the count sheet**. It is a CSV file with every product, its SKU and the stock the system believes. `[screenshot]`
2. Open it in Excel. Type the number you really count on the shelf in the count column. Change only the count column and only rows you counted.
3. Save as **CSV** (File → Save As → CSV). Not `.xlsx`.
4. Upload the file on the Stock count page.
5. **Read the preview.** It shows every change as old number, new number and difference. Check the big differences against the shelf. Rows with a problem (wrong SKU, a letter instead of a number, a negative number, more than 1,000,000) are named, and are not applied. If two stock locations have the same name, use the location's ID in the location column (the downloaded sheet already does), or give them different names. `[screenshot]`
6. If the preview is right, **apply** it and confirm. Nothing changes before this step.
7. Check two products on the shop: the badge should match.

When a product goes from 0 to more than 0, customers who pressed **Notify me** get an email.

## One product

Open **Products**, open the product, then its variant. Change the stock level there. For a few products this is quicker than a CSV.

## Settings that affect stock states

Under **Settings → Business & legal → Stock**:

- The **low stock threshold**: below this number the shop says "Low stock".
- The **Notify me** and **Request this product** switches. If you turn Notify me off, price alerts stop too.

## Products you no longer get

On the product page, the card **Discontinued by the maker** marks a product the maker no longer makes. The shop then says so and stops selling it.

## Things to know

- Stock is the shop's own number. It does not come from any other program.
- The count in the sheet replaces the system number. If an order comes in between downloading and uploading the sheet, count again for those products.
- Every stock change is in the Activity log.
