# 3. Adding and editing products (পণ্য)

[এই পেজটি বাংলায় পড়ুন](bn/03-products.md)

Do you take part in the trial of the new admin? [Chapter 13](13-new-admin.md) shows how to find, add and change products and prices there. This page is about the old admin.

Where: **Products**. Open a product to see its page with several cards (boxes). Each of our cards has its own save button. Save one card before you go on to the next.

Who can do what:

| Job | Who |
|---|---|
| Texts, photos, specs | Owner, Manager, Content & SEO, Writer |
| New products, import from a CSV file | Owner, Manager |
| Prices | Owner, Manager |
| Cost price | Only the Owner can change it. Manager and Accounts can see it |
| Stock | Owner, Manager, Warehouse / Stock |

Developer / our support can change prices and products too.

## Change a price

The box **Price** is at the top of every product page.

1. Open the product. The box **Price** shows what customers pay, in taka. A product with several variants has one line per variant, with its name and SKU.
2. Type the new price under **New price (whole taka)**.
3. Press **Save price**.
4. Look at the product on the shop.

You never need the menu of the box **Variants** or its **Edit prices** table for this.

**Does a save say that the product has a special price?** That is a price for some customers only, for example for a customer group or from a certain quantity. Change the normal price in the box **Price**: the special price stays. Do you want to remove the special price? **This removes all prices of the variant**: the normal price, a "Price Bangladesh" and every special price. Does the variant have another special price that must stay? Do not do this, ask our support. Otherwise:

1. Write down the normal price and the card price.
2. Open the variant. In the card **Price info**, empty **Card price**, switch on **Call for price** and press **Save price info**. Customers cannot buy the variant now.
3. Switch **Call for price** off and press **Save price info** again.
4. Go back to the product and type the normal price in the box **Price**. Press **Save price**. Then enter the card price again in the card **Price info**, if there was one.

**Does the box say the product also has a "Price Bangladesh"?** Then customers pay that number, not the shop price. Leave **Remove "Price Bangladesh" when I save** ticked (it is ticked already) and save the price: then customers pay the price you typed.

**Does the box say "This product has no price: customers cannot buy it"?** Type the price and press **Save price**.

**Does a field New card price (whole taka) appear?** The product has a card price that does not fit the new price (it must lie between the price and 1.5 × the price). The box suggests one with the same markup as now; change it if you like, or tick **Remove the card price instead**. **Save price** saves both together.

Customers who set a **price alert** at or above the new price get an email.

Is the price too low? Then it is below the cost price plus the minimum margin of your shop, and it is not saved. Check the number. Only the Owner can save it all the same: write why under **Why this price?** and press **Save with this reason**. The reason goes to the activity log, so do not write cost prices there. Roles that cannot see cost prices can only raise the price of a product that has a cost price. Is the minimum margin of your shop 0%? Then the lowest price is the cost price itself.

Roles that may see prices but not change them see the box without the field and the button.

### Card price, call for price and cost price

The box **Price** shows the card price and whether call for price is on. To change them, press **Change card price or call for price** in the box: it opens the variant. Its card **Price info** has:

- **Card price**: only if paying by card costs more. Empty = no separate card price. It must lie between the price and 1.5 × the price; when a new price no longer fits it, the box **Price** asks for the new card price and saves both together.
- **Call for price**: hides the price and the cart button, and customers call you. **Switching it on deletes all prices of the variant, also special prices, for example for a customer group.** Is there a card price? Empty **Card price** first, or it is not saved. To sell normally again, switch it off, save, and type the price again in the box **Price** on the product page.
- **Cost price** and the margin: only roles that may see the cost price see this part.

## Change the name, description and photos

1. Open the product. Press **Edit** in the menu of the first box. Change the title or description and press **Save**.
2. For photos, open the menu of the box **Media** and press **Edit images**. Upload JPEG, PNG, WebP, AVIF or GIF. Put the best photo first.

   ![The window Edit images with three photos and the upload box](img/03-media.webp)

3. Is there a real photo now? In the card **Model, warranty and key specs**, switch off **No real photo yet**. In the card **Search engines (SEO)**, switch off **Hide from Google** when the product is ready to be found.

A new title does not change the web address. The address is the field **Handle**. If you change it, the old address leads to the new one by itself.

## Our notes on this product

This card holds the shop's own texts. What you leave empty is not shown.

- **Shop note**, **Reviewed by**, **What is good**, **What to know before buying**, **Best for** and **In the box**. Write one point per line. **Reviewed by** is public: a team name is fine.
- **Product name in Bangla** and **Description in Bangla** for the Bangla pages. If they are empty, the Bangla page shows the English text.
- **Whose text is the description?** Choose **Our own text** when you have rewritten it yourself. When the description changes later, this mark is cleared: choose it again.
- **Warranty terms**: who gives the warranty and where to claim it. The length is in the card **Model, warranty and key specs**, and the two must agree.
- **Compare with** and **Frequently bought together**: up to three products each. Type the **Handle** of each product, one per line.
- **Product video**: a YouTube or Vimeo link. It loads only after the customer taps play.
- **360° view** and **Spec sheet**: links to files that you uploaded in the Media library.

## Model, warranty and key specs

- **Model number**, and the **Maker's part number (MPN)** if you know it.
- **Warranty (months)**: a whole number, such as `12`. Empty = the page promises no warranty. Write only what the maker or the shop really gives.
- **Key features**: one per line, up to 10.
- **Extra spec rows**: one per line, written as `Name: value`, for example `Resolution: 4MP`.
- **Show first in Featured on the home page**: the product comes before the newest ones in the Featured row.

Press **Save**. The website follows within a few minutes.

### Safety words on locks, brackets and doors

An orange note appears under a text with these words. It names them and never stops you from saving. For the English name and description, it is at the top of the card **Our notes on this product**. Category texts have it too.

| Words that bring the note | Write instead |
|---|---|
| **Never write these.** fire door, fire-rated or fireproof door, ফায়ার ডোর, ফায়ার দরজা, অগ্নিরোধী দরজা | The door materials the maker names: "Works with wood, metal and glass doors" · "সঠিক ব্র্যাকেট দিয়ে এটি কাঠের, মেটালের ও কাচের দরজায় ব্যবহার করা যায়।" |
| **Never write these.** emergency exit, safe exit, escape route, panic exit, "opens in a fire", জরুরি এক্সিট, ইমারজেন্সি এক্সিট, "আগুন লাগলে দরজা খুলে যায়" | How the door is opened: "It is released by the controller or an exit button" · "কন্ট্রোলার বা এক্সিট বাটন দিয়ে খোলা যায়।" |
| **Never write these.** fail-safe, fail-secure, ফেইল-সেফ, ফেইল-সিকিউর | Nothing, or the plain sentence in the next row if the maker's sheet says it |
| **Only if the maker's sheet for that exact model says it.** "opens when the power is cut", "stays locked in a power cut", "needs constant power to stay locked", "বিদ্যুৎ গেলে খুলে যায়" | The sheet says it opens: "The lock opens when the power is cut" · "বিদ্যুৎ চলে গেলে লক খুলে যায়।" The sheet says it stays locked: "The door stays locked when the power is cut" · "বিদ্যুৎ চলে গেলেও দরজা লক হয়েই থাকে।" No sheet: "Ask our team what this lock does when the power is cut" · "বিদ্যুৎ চলে গেলে এই লক কী করে, তা আমাদের টিমের কাছে জেনে নিন।" |

The note also appears under the sentence with the maker's sheet: that is fine, save it.

A cable's fire class, an exit sign light and a break-glass button are fine. The note can also appear on general advice that promises nothing about a product: read the text once more, and leave it if that is so.

## Door products (locks, exit buttons, terminals)

The Security builder uses only products whose door fields are filled in. Open the product, card **Specifications**, press **Show door fields** (only the Owner and our support, who may change the Builder rules, can fill them in). Fill them in from the maker's datasheet for **that exact model**. If the datasheet does not say it, leave the field empty: do not guess. Then choose the product in **Builder rules**, tab **Security**.

## Add a new product

1. **Products → Create**. Type the title and the description. Press **Continue**.
2. Choose the category. A new shop has no categories yet: make them first ([chapter 4](04-categories-redirects.md)). Leave **Sales channels** as it is. Press **Continue**.
3. In the table, type the **SKU** and the price under **Price BDT**. Leave **Price Bangladesh** empty.
4. Tick **Managed inventory**. **Without this tick the shop does not count the stock, and customers can order any number.** Leave **Allow backorder** without a tick.
5. Press **Save as draft**. The product page opens.
6. Choose the **Brand**, upload the photos and fill in the cards above.
7. Enter the stock (see below).
8. Is everything right? Press **Edit** in the menu of the first box, set **Status** to **Published** and press **Save**.
9. Look at it on the shop, on a phone too: category page, search and product page. Search can take a few minutes.

A SKU belongs to one product only. Do not use an old SKU again.

A product without a price cannot be ordered.

### The first stock of a new product

A new product is not linked to a location yet. In **Inventory → Stock by location** it shows only "–", and there is nothing to press. Do this once (Owner, Manager, Warehouse / Stock):

1. Open **Inventory** and open the product by its SKU.
2. In the box **Locations**, press **Manage locations**. Tick the showroom or warehouse where the goods are. Press **Save**.
3. Open **Inventory → Stock by location**, find the product, press the `0` and type how many you have. Press **Save**.

Many new products at once? Use the stock count sheet ([chapter 2](02-stock.md)). It links them by itself.

### Start counting a product that was not counted

**Pack its open orders first.** For orders placed while a product was not counted, no units are held, and they cannot be packed once it is counted. Until they are packed or cancelled, the shop refuses to switch counting on and names those orders. Then open the variant, press **Edit**, switch on **Manage inventory** and press **Save**. Was it counted before? Its last numbers come back: count the shelf and correct them.

Is it counted already, and does packing such an order fail with "No stock reservation found"? Do this (Owner, Manager):

1. Open the variant, press **Edit**, switch off **Manage inventory** and press **Save**.
2. Pack the order.
3. Switch **Manage inventory** on again at once and press **Save**. Until then customers can order any number.
4. Count the shelf and enter that number. The units you just packed were not taken off the old number. Do not count them, and do not subtract them from your count.

## Take a product off the shop

Press **Edit** in the menu of the first box, set **Status** to **Draft** and press **Save**. The product leaves the shop. Texts, stock and history stay. Do not delete it.

Are you not sure whether something is right? In the card **Flag for check**, write what needs checking. Only staff see it. There you can also tick **Also take it off the website (draft)**. When it is solved, press **Mark as checked**.

The card **Possible duplicates** shows products with the same model or name. Keep one, and set the other to **Draft**.

## Find products that need work

Where: **Products overview**. Press a filter: **No price**, **No category**, **Stock not counted**, **No description**, **Distributor's copy**, **Needs photo**, **Hidden from Google**, **Needs check**, **Possible duplicates** or **Low stock**. Press a product to open it. A few a day is enough. **Stock not counted** means that **Managed inventory** has no tick: customers can order any number, even when nothing is left.

## The Media library

Where: **Media library** in the menu. Every public photo of the shop is here. Upload a picture once and use it again.

- **Upload:** drop the files on the box or press **Choose files**. Photos: JPEG, PNG, WebP or AVIF, up to 5 MB each. Documents: PDF, up to 10 MB.
- **Find:** search by file name, tag, alt text or product.
- **Alt text:** open a file and describe the picture in English and Bangla. This is for people who cannot see it, and for Google.
- **Delete:** a file that is still used somewhere cannot be deleted. Remove it there first. The file shows **Where it is used**. Be careful with the shop's logo: it can be deleted by mistake.
- **Put a photo on a product:** open the product. In the card **Photos from the library**, press **Pick from library**, tick the photos and press **Add to this product**. To change the order or remove a photo, use **Edit images**.
- **Datasheets, manuals and warranty cards:** upload the PDF here first. Then open the product. In the card **Documents (PDF)**, press **Add a document**, choose it, type a title in English and Bangla and press **Save documents**. Customers find it under **Downloads**.

All roles can look. Owner, Manager, Content & SEO and Writer can upload, change and delete.

## Bulk prices (lower price for a larger quantity)

Only in shops where this is switched on. Open the product, then its variant. In the card **Bulk prices**:

1. Press **Add a bulk price**.
2. Type **From quantity** (2 or more) and **Price each** in whole taka, lower than the normal price.
3. You can add up to four rows. Each row must be cheaper than the one before.
4. Press **Save**. To stop bulk prices, remove all rows and save. A bulk price below the minimum margin can only be saved by the Owner, with a reason.

Is one of the bulk prices for one customer group or one region only? Then the card shows the prices but cannot change them. Do you want to keep that price, or are you not sure which one it is? Remove nothing and ask the Owner or our support. To remove it:

1. Open **Price Lists** in the menu, then "Bulk pricing". In the box **Products**, press **Edit prices** in the menu of the product.
2. Press the small icon in the price cell of the variant. The quantity prices open. Remove the row with its X (not the X beside a quantity) and press **Save** there. Then press **Save** on the page.
3. Now you can change the prices in the card **Bulk prices** again. They are for every customer: do not type the price of one group there.

The cart takes the lower price by itself. A flash deal and a bulk price are never added up: the customer pays the lower one.

**Do not delete the price list called "Bulk pricing" under Price Lists.** That removes every bulk price.

## Cables sold by the metre

Open the variant. In the card **Sold by**, choose **Metre** or **Piece**.

- **Metre:** the price of the variant is the price of one metre. Type the minimum and the step, for example 5 and 5: then customers can order 5, 10 or 15 metres.
- **Piece:** a whole box or coil is one piece.

Do you sell the same cable both ways? Add a second variant for the box or coil, with its own SKU and price.

## Discontinued by the maker

See [chapter 2](02-stock.md).

## Add or change many products with a CSV file

With a CSV file you can add new products, or change products that are already in the shop. **Use two separate files for that.** Only the Owner and the Manager can do this (and our support). While an import is running, nobody edits products: tell your colleagues.

For products that are already in the shop:

- Always start from a new file from **Products → Export**. It has all their variants, prices and IDs. Do not use an old file: it would put back the old prices and texts.
- Open it as in steps 2 and 3 below, never with a double click. Excel can damage long barcodes and Bangla letters, or turn a SKU such as `3-12` into a date. The shop does not always notice that.
- Change only what you need. Do not delete rows, columns or cells of these products, unless the shop's window tells you to.

1. New products: open **Products** and press **Download our template** below the list. Do not use the template on the import page: it has price columns for euro and dollar, not for taka. Products of the shop: use the file from **Products → Export**. Keep a copy of the file.
2. In an empty Excel file, press **Data → From Text/CSV** and choose the file. As **File Origin** choose **65001: Unicode (UTF-8)**, and as **Data Type Detection** choose **Do not detect data types**. Then press **Transform Data**. Do not open the file with a double click: Bangla letters, signs such as "°" and long barcodes can then be damaged.
3. A second window opens. Does the top row show "Column1" instead of the real column names? Press **Use First Row as Headers**, once. Is there a step **Changed Type** (or **Changed Type1**) in the list on the right? Delete it with the **X** beside it, because it can damage barcodes. Then press **Close & Load**.
4. Fill in or change the products. Every product needs a **Handle** and a **SKU** that no other product has. Is a SKU only digits, or does it start with 0? Excel can change it: check it again before you save.
   - New products: leave the columns with **Id** in the name empty. Copy the value under **Product Sales Channel 1** from the example row into every row. Then delete the whole example row.
   - Products of the shop: do not change or empty the columns with **Id** in the name.
5. Type prices only under **Variant Price BDT**, and only the number: 4500, not 4,500 and not ৳4500. Do not add a price column for another currency: the shop saves it, and then every later file with these products needs that column too.
   - Leave **Variant Metadata** as it is. If you type something there, the shop loses what it kept there for this variant, for example that a cable is sold by the metre. Changes in columns that start with **Variant Metadata.** (with a point), such as **Variant Metadata.sold_by**, are ignored: the shop keeps what it has.
6. Save as **CSV UTF-8**, not as plain **CSV** and not as `.xlsx`. Do you see strange signs such as `â€“`, or a barcode such as `8.9E+12`? Do not import the file: start again from the copy.
7. **Products → Import**. Choose the file, but do not press **Import** yet. Wait until you see how many products will be created and how many updated. In a file with new products, **"Updated" must be 0**. In a file with products of the shop, **"Created" must be 0**. Is a number wrong? Press **Cancel**. Is everything right? Press **Import**: the import then starts at once, without another question.
8. Wait for the message under the bell. Then check a few products and their prices. New products: enter the stock too (see "The first stock of a new product").

**What the shop checks.** The whole file is checked when you choose it, and again when you press **Import**. If something is wrong, nothing is imported. A window then lists the problems, with the row or the product. You can copy the list.

The shop refuses a file that:

- has more than 1,000 rows
- has new products and products of the shop together
- still has the example row of the template
- has a price with a comma, letters or a currency sign, a price of 0 or less, or one with more than two digits after the point
- has a SKU, barcode or **Handle** that Excel shortened, such as `8.80E+12`, or a title or description with damaged letters, such as `???` or `à¦•`
- has the same column twice
- has a second column with prices in taka that no product in the file needs: delete that column. Perhaps you added it, or **Products → Export** made it because a customer group has its own price in that region
- has something other than TRUE or FALSE under a column such as **Variant Manage Inventory**
- has a **Variant Id** twice, or one that the product does not have
- would remove a price, a variant or an option of a product
- has a product with a special price, for example for a customer group: a file can't hold such a price. Take the product out of the file and change it on the product's page, its normal price in the box **Price**
- uses an option value that the product does not have, for example "a" instead of "A"
- would remove all photos, categories, tags or sales channels of a product
- would take a product off the website
- has a SKU, barcode or **Handle** twice, or one that another product already has
- has a **Handle** that is the address of a category or of a page of the shop itself, such as `cart` or `offers`
- names a sales channel, category, collection, type, tag or product that is not in the shop
- gives a product a shipping profile that our checkout cannot use
- lowers a price of a product to below the minimum margin: the Owner sets such a price in the box **Price** on the product's page

**If the file leaves out only some photos, tags or categories of a product, the import removes them.** The shop does not stop that.

**The shop can't see a price that is only wrong**, for example 450 instead of 4500. Check a few prices after the import.

**Is a value from your file missing in the option?** The window tells you to add it under **Manage**. Type it there. Does it say "No results"? Then several products share this option. Go to **Products → Options**, open the option, open the menu (three dots) and press **Edit**. Type the value, press Enter and save. Then go back to the product, choose the value under **Manage** and save. Now choose the file again.

**If it goes wrong:**

- **A window "Nothing was imported" opens:** nothing in the shop was changed. Correct the file and choose it again. Does the window say that another import is still running? Your file is fine: wait a few minutes and press **Import** again.
- **Only a short message with a row number appears:** nothing was saved. Correct that row and choose the file again.
- **"Failed to import products from file":** Some changes may have been saved. Check the products, or import the corrected file again. Ask support for the reason: it is in the server log.
- **The import worked, but a product is not on the shop:** open the product. Does the box **Sales Channels** say "Not available in any sales channels"? The channel in the file was wrong. Press **Edit** there, tick the channel of the website (**Web**) and press **Save**. Also check that the product is **Published** and has a price.
- **"Product import: photos not changed" under the bell:** the import worked, but the photos of the products in that message stayed as they were. Somebody changed or was saving these photos after you chose the file, or a photo in the file is no longer in the Media library. A new product in that message was made without photos. Open each product and check its photos. Correct them with **Edit images**. Do not import the same file again for this: it can remove the photos that a colleague added.

### Only specifications

For the specifications of products that are already in the shop there is a separate file. It changes no prices. Open **Products overview** and find **Import specs from a CSV file**. Press **Check the file** first: it shows every wrong line and saves nothing. Then press **Import the good lines**. An empty box keeps the old value, and `-` clears it.

## The first catalogue

We load the first catalogue once. After that, your staff change products in the admin. Do not ask us to load it again when prices or specs have been changed: that would overwrite them. Ask us first.
