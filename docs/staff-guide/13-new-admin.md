# 13. The new admin (panel)

The shop is getting a new admin. It is at its own address, `{PANEL}` (for example `https://panel.<your domain>`). First a few people try it for about a week. This is the trial. Everyone else keeps working in the admin you know. In this chapter that one is called **the old admin** (`{ADMIN}`).

Both admins change the same live shop. A price that you save in one is at once the price in the other. There is no test copy.

The new admin is in English only for now.

## Your first day

1. Open `{PANEL}` and sign in with your usual admin email and password. Save the address in your browser.
2. Is your password short, old or also used somewhere else? Change it first: on the sign-in page of the old admin, press **Reset** beside "Forgot password?". Use at least 12 characters, and **a password that you use nowhere else**. The new admin has no email code in front of it, so your password is the lock on the door.
3. Use your own login only. Sign out on a shared computer: press the person icon at the top right, then **Sign out**.
4. Do your product, price and stock work in the new admin. For other jobs, see the list below.
5. Something is wrong or hard to find? Tell the person who runs the trial, on the same day. Each problem gets its own report, so send them one by one:
   - what you wanted to do, and on which page (copy the address)
   - what you saw: the exact words, or a screenshot
   - the time, and whether you could do it in the old admin

   **Never send** a password, customer details or cost prices. Cover them in a screenshot.
6. Can't wait? Do the job in the old admin. It always works.

### Which admin for which job

| Job | Where |
|---|---|
| Find, add and edit products, photos, specifications, search texts | New admin |
| Prices, also of many products at once | New admin |
| Stock of one product | New admin |
| Sale of one product, campaigns, flash deals, coupons | New admin: the card **Sale**, or **Promotions** |
| Look at orders and customers | New admin |
| See where the parcels are, print parcel labels, compare the couriers | New admin: **Orders**, then **Shipments** |
| **Stock of many products at once**, the stock count sheet, moving stock to another location | Old admin ([chapter 2](02-stock.md)) |
| Goods on the way, reorder points, low stock level, discontinued products | Old admin ([chapter 2](02-stock.md)) |
| Work on an order: call, pack, book a courier, tracking number, what happened to a parcel, invoice, cash, returns | Old admin ([chapter 1](01-orders.md)) |
| Import or change products with a CSV file | Old admin ([chapter 3](03-products.md)) |
| Add a variant, **Sold by** metre or piece, **Our notes on this product**, PDF documents, door fields | Old admin ([chapter 3](03-products.md)) |
| Remove a special price, for example of a customer group | Old admin ([chapter 3](03-products.md#change-a-price)) |
| The Media library itself: upload, tags, delete | Old admin ([chapter 3](03-products.md#the-media-library)) |
| Reviews and questions | New admin: **Reviews & Q&A** |
| Customer requests (**Demand**) | Old admin ([chapter 7](07-reviews-demand.md)) |
| Brands, categories and their filters | New admin: **Catalogue** |
| Delete a category, add a filter page or edit its text | Old admin ([chapter 4](04-categories-redirects.md)) |
| Change a customer, settings, staff, SEO Center | Old admin |

Your role is the same in both. A menu, card or button that is missing is not for your role ([chapter 11](11-menu-by-role.md)).

## Sign in

1. Open `{PANEL}`.
2. Type your **Email** and **Password** and press **Sign in**. The page **Home** opens.

- **"Email or password is wrong."** Check both. After 5 wrong tries your sign-in is locked for 15 minutes, in both admins ([chapter 0](00-start.md)).
- **"Too many attempts. Wait and try again."** Wait a minute and try once more. Does it say the same? Wait 15 minutes. Still the same? Wait an hour, or use the old admin.
- **"Sign-in did not finish."** Your account asks for a second step. Use the old admin and tell the person who runs the trial.
- **You forgot the password:** press **Reset** on the sign-in page of the old admin. The new password works in both.

After 30 minutes without work, and after 10 hours in any case, you must sign in again.

## The menu

![The menu of the Owner in the new admin](img/13-menu.webp)

The menu is on the left. On a phone it is at the bottom, and **More** shows the rest.

- A small arrow **↗** beside a name means: this opens the old admin in a new tab.
- **Automations** and **Insights** say "Comes later". There is nothing to do there yet.
- The box **Ask or jump anywhere** at the top finds pages and products. You can also press **Ctrl K**. Type a page, a product name or a SKU, and press Enter.

## Find a product

1. Open **Catalogue**.
2. Type a name or SKU under **Search**. You can also choose a **Brand**, a **Category** or a **Stock** state.
3. Press the product.

- The tabs **All**, **Active**, **Draft**, **Low stock** and **Out of stock** show only these products.
- **Needs work** shows what is missing, for example **No price** or **Needs photo**. Press one to see the products.
- To see everything again, press **Clear filters**.
- **Several products at once:** tick them. A bar with **Publish** and **Make draft** appears (Owner, Manager).

## The product page

![A product in the new admin with the cards Basics, Status, Stock and Brand](img/13-product.webp)

The page has several cards. **Save** appears in a card when you change something there. **Each card saves only itself**: save one before you go on to the next. "Unsaved changes" means that the card is not saved yet.

- **Preview** opens the product on the shop. A draft has no such button.
- **Status**: choose **Published** or **Draft** and press **Save**. Is something missing, such as the photo or the price? Then the page names it and asks first.
- **Something wrong with this product?** Press **Flag for check**, say what is wrong, and a colleague can look at it. Only staff see it.
- **"Someone else changed this meanwhile"**: a colleague saved first. Copy what you typed, press **Load again** and do it again.
- **The same with photos:** did an upload say "This product was changed meanwhile"? Press **Retry** beside that photo. Is **Retry** grey? You also moved or removed photos and did not save that. Press **Undo changes**, then **Retry**, and move or remove them again. In the window **Pick from library**, press **Load again** and then **Add to this product**. The photos you chose stay chosen.

## Add a product

Owner and Manager.

1. Open **Catalogue** and press **Add product**.
2. Type the **Name** and the **SKU**. A SKU belongs to one product only.
3. Look at **Already in the shop?** beside the form. It shows products with a similar name or SKU. Is yours there? Do not add it again.
4. Choose the **Brand** and the **Category**. Type to find one. Is it not in the list? Press **Create "…"**. Check the spelling first: a new brand shows in the shop at once, so the page asks once more: press **Add brand**. A new category stays hidden in the shop for now.
5. Under **Price**, choose **Price** and type the **Cash price (Tk)**, or choose **Call for price**.
6. Press **Create as draft**. The product page opens. Customers do not see the product yet.
7. Add the photos, the specifications and the stock (see below).
8. In the card **Status**, choose **Published** and press **Save**.
9. Press **Preview** and look at the product, on a phone too.

## Change a price

Owner and Manager. The prices are in the card **Basics**, in small boxes (tiles). A product with several variants has tiles for each variant.

![The tiles Cash price, Card price and Cost with the switch Call for price](img/13-price-tiles.webp)

1. Under **Cash price**, press **Change**.
2. Type the price in whole taka and press **Save**.
3. Press **Preview** and check the price on the shop.

- **Does it ask for a new card price?** The old one does not fit the new price. Keep the number it suggests, type another one, or tick **Remove the card price instead**. Both are saved together.
- **Does it say that the product also has a "Price Bangladesh"?** Customers pay that one. Leave **Remove "Price Bangladesh" when I save** ticked. Then customers pay the price you typed.
- **"Not saved: below the minimum margin"**: check the number. Only the Owner can save it all the same: write the reason and press **Save with this reason**. The reason goes to the activity log, so do not write cost prices there.

**Card price**: press **Change**. Only needed if paying by card costs more. Empty = no card price. It must lie between the cash price and 1.5 × the cash price.

**Call for price**: this switch hides the price, and customers call you. **Switching it on deletes the cash price, the card price and every special price**, for example of a customer group. The page names the prices first and asks. To sell normally again, switch it off, type the cash price and press **Save price**. Then enter the card price again.

**Cost · margin**: only roles that may see cost prices have this tile. Only the Owner can change the cost.

### Quantity prices

Only in shops where this is switched on. It is the same as **Bulk prices** in the old admin: a lower price for each piece when a customer buys more.

1. In the card **Quantity prices**, press **Add a quantity price**.
2. Under **From (pieces)**, type from how many pieces. Under **Price each (৳)**, type the price of one piece.
3. Press **Save quantity prices**.

You can add up to four rows. Each row needs more pieces and a lower price than the row above. To stop them, remove all rows and save.

Does the card say that a price is for one customer group or one region only? Then you cannot change the prices here. Remove nothing, and ask the Owner or our support.

### Sale

The card **Sale** puts one product on sale for some days. The steps are in [chapter 5](05-flash-deals.md#from-the-product-screen-one-product).

## Change many prices

Owner and Manager. Other roles that may see prices can look.

![The page Prices with one changed price and the bar with Save](img/13-prices.webp)

1. Open **Prices** in the menu.
2. Find the products: use **Search**, **Brand** or **Category**, or tick **No price only**. A page shows up to 50 products.
3. Type the new prices. A changed row says **Changed**. The bar at the bottom counts your changes.
4. Check the numbers once more: **450 instead of 4500 is saved without a question if it is not below the minimum margin.**
5. Press **Save**. Every row that was saved says **Saved**.

- **A row was not saved?** The others are. The row says why and keeps what you typed. Correct it and press **Save** again.
- **"Changed by someone else meanwhile"**: look at the new price in that row, correct yours if needed and press **Save** again.
- **A row asks for a new card price:** keep the number, change it, or tick **Remove the card price instead**.
- **Below the minimum margin:** these rows are not saved. The Owner is then asked for one reason for all of them.
- **Call for price** works here too. Switching it on deletes the prices of that row when you save, also special prices. To switch it off, type a price in the same row.
- **Discard** drops everything that is not saved.
- **Save before you go to the next page or change a filter.** The page asks first, but what is not saved is lost.
- At most 50 rows are saved at once. Press **Save** again for the rest.

**Stock for many products at once is still done in the old admin**: **Inventory → Stock by location** or **Stock count** ([chapter 2](02-stock.md)).

## Photos

The photos are at the top of the card **Basics**.

1. Press **+ Drop** (on a phone: **Add photos**) and choose the photos, or drag them onto it. JPEG, PNG, WebP, AVIF or GIF, up to 5 MB each. They are added at once.
2. Is the photo already in the Media library? Press **Pick from library**, choose it and press **Add to this product**. You do not see the button? Save or undo your photo changes first. Some roles do not have it.
3. The first photo is the main one. Use the arrows under a photo to move it, or drag it. Then press **Save photos**.
4. To take a photo off the product, press the bin under it, then **Remove**, then **Save photos**. The file stays in the Media library.

Does the page ask to switch off "No real photo yet"? If it is a real photo of the product, press **Switch it off**.

## Specifications

1. Choose the category first, in the card **Categories**, and save it. The category decides which fields you see.
2. Fill in the card **Specifications** from the maker's datasheet and press **Save**. You are not sure? Leave the field empty: do not guess.
3. In the card **Model, warranty and key specs**, fill in the model number, the **Warranty (months)** and the key features. Press **Save**.

Does the card say "No specifications are set up for this product's category yet"? Use **Extra spec rows** in the card **Model, warranty and key specs**, and tell the Owner.

## Stock

Owner, Manager and Warehouse / Stock can change it. This is for one product.

![The window Stock per location with the number on hand](img/13-stock.webp)

1. In the card **Stock**, press **Stock per location**.
2. Count the shelf. Under the right location, type the number beside **On hand** and press **Save**.

- **Reserved** units belong to orders that are not packed yet. They are still on your shelf: count them too. Do not count parcels that are already packed.
- **A new product says "Not counted at any location yet."** Choose the location under **Start counting at**, type the **Units on the shelf** and press **Start counting**.
- **"Stock is not counted: customers can order any number."** Only the Owner and the Manager can change this. Pack its open orders first ([chapter 3](03-products.md#start-counting-a-product-that-was-not-counted)). Then press **Count stock**, read the question and press **Count stock** again. Now press **Stock per location**, count the shelf and save the number. Was it never counted before? The shop shows it as out of stock until you do this.
- **"The stock changed meanwhile"**: somebody packed or changed it just now. Check your number and save again. **"Someone else counted here first"** means the same. **"Not saved: the stock is being changed"**: try again in a moment.
- **A kit or bundle** has no number of its own. Change the stock of its parts.

## Shipments and couriers

Open **Orders** and press **Shipments**. The list shows every packed parcel, last packed first. Store pickups are not in it.

- **The tabs** say where the parcels are, for example **Waiting for a courier**, **On the way** or **Failed attempt**. Choose a **Courier** or the days the parcels were packed to see fewer.
- **The cash** at the top is what customers still have to pay for parcels that are out: once for the couriers, once for your own team. A parcel whose amount is not certain is not in it.
- Press an order number to see the order. Press a tracking number to open the courier's page.
- **Print labels:** tick the parcels and choose the paper. The PDF opens in a new tab. It has every packed parcel of these orders that is not delivered yet.
- **"Booking not certain"**: the courier may have the parcel already. Look on the courier's website before you book it again.
- To book a courier or to enter what happened to a parcel, press **Book and update parcels**. It opens the old admin.

**Courier performance** (top right) shows, for each courier and your own team, what happened to the parcels packed in the last 30 days: how many were delivered, how long it took, and how many had a failed attempt, came back or got lost. Press a number to see these parcels. Below the table you read what each number counts.

- The list that opens has only the parcels that are counted. Take the tick away at **Only parcels counted in Courier performance** to see all of them again.
- A booking that is cancelled before the courier picks the parcel up counts for no courier. Its number is above the table. If the shop does not know whether the parcel was picked up, it is a cancelled booking too.
- Not shown yet: how many parcels came on time, and how long a courier takes to pay out the cash on delivery.
- The numbers are only as good as what staff enter. A parcel that you mark as delivered two days late makes the courier look two days slower.
- With few parcels, look at "3 of 4", not at which courier is better.

## Reviews and questions

Open **Reviews & Q&A** in the menu. Needs the reviews permission. What to approve and what not: see [chapter 7](07-reviews-demand.md).

- **Pending reviews**: **Approve** puts the review on the shop. **Hide** keeps it off the shop. **Reply publicly** opens a box for your reply; **Approve with this reply** then does both together. To approve up to 10 at once, tick them and press **Bulk approve**.
- **Unanswered questions**: type the answer, choose the name under **Answer as** and press **Publish answer**.
- **Published**: choose **Reviews** or **Questions**. Press **Edit reply** to change or remove a reply, or **Edit answer** to change an answer. **Hide** takes it off the shop.
- **Hidden**: everything that was hidden, and what was rejected in the old admin. **Approve** (a review) or **Publish answer** (a question) puts it on the shop.
- **Blocked customers**: press **Unblock** to let a customer write again. To block somebody, press **Block customer** on one of their reviews or questions. Do that **before** you delete them: afterwards there is nothing left to block from.

If it says "This changed while you were writing", your text is not saved yet. Read the card again, then press **Go on with my text** and save, or press **Drop my text**. If it says "This left the list while you were writing", copy your text if you still need it, then press **Drop my text**.

## Brands

Open **Catalogue** and press **Brands**. The list shows each brand's logo, web address, number of products, order, and if the shop shows it. Press a name to open the brand. Each card has its own **Save**.

- **Brand**: name, web address, logo, website, order and **Show on the shop**. A lower order number comes first.
- **Change the web address**: within a minute the old address leads to the new one, so old links keep working.
- **Show on the shop** off: the brand's page is hidden. Its products stay on sale.
- **The texts**: the intro, the text under the products, questions, series, badges, recommended products and what Google shows. English and Bangla are side by side. Without a Bangla intro the English one is shown.
- **Delete this brand**: only when no product has it. Its old address then shows "page not found". To take a brand away for a while, switch off **Show on the shop** instead.

If it says "Someone else changed this brand meanwhile", nothing was saved. Copy what you typed, press **Load again**, and make your change again.

Content & SEO staff can change the texts, not the brand itself.

## Categories and filters

Open **Catalogue** and press **Categories & filters**. The tree is on the left; press a name to open that category. Each text card has its own **Save**. Filters and the order are saved at once.

- **Add category**: type the name and choose what it goes under. It starts hidden. Write its texts first, then switch on **Shown in the shop**.
- **Change the order**: press **Reorder**, then drag a category or use its arrows. **Move** puts it under another main category, or makes it one. Press **Done** at the end.
- **Change the page address**: the page first shows the old and the new address. Press **Change address**. Within a minute the old address leads to the new one, so old links keep working.
- **Shown in the shop** off: the category and everything under it leave the shop. The products stay on sale.
- **Filter attributes**: which filters customers see beside the products, how they look and in which order.
- **Filter pages that Google may index**: **Hide from Google** or let Google index one again. To add one or edit its text, use the old admin.

When something is not saved:

- **"This address was not accepted"**: a page of the shop itself, a product or another category has it. Type another one.
- **"Someone else changed this category meanwhile"**: copy your text, press **Load again** and make your change again.
- **"Another save of the categories is still running"**: what you typed is still there. Try again in a moment.

Content & SEO staff can change only the texts and the filter pages.

## Activity: who changed what

The card **Activity** is at the end of the product page. It shows the last 20 changes of this product, its prices and its stock: who, when and what. Press **Show … changes** to see the old and the new value. Buttons such as **Prices** and **Stock** show one kind only.

Only roles that can open the Activity log see this card, for example Owner, Manager and Accounts. **Full activity log** opens it in the old admin.

## When a screen opens the old admin

Some jobs are not in the new admin yet. Then a link or button opens the right page of the old admin **in a new tab**. That is not a mistake.

1. The old admin may ask you to sign in, and for the code by email first ([chapter 0](00-start.md)). It is the same email and password.
2. Do the job there and save it.
3. Close that tab. The new admin is still open in the other one. Reload its page to see the change.

You find these links here:

- **Menu:** the names with **↗**.
- **Product page:** **Open in the old admin** at the top.
- **Order:** the buttons with "old admin", for example **Pack** or **Book the courier**.
- **Shipments:** **Book and update parcels** and **Record courier cash**.
- **Site editor** opens the editor for pages, banners and blog posts, also in a new tab.

**The other way round:** in the old admin, a product and the page **Products overview** have the link **Open in the new admin ↗**. You do not see it if your sign-in asks for a code from an app: the new admin cannot do that yet.

## When something goes wrong

| You see | Do this |
|---|---|
| "Your role does not allow this" | Ask the Owner if you need it for your work |
| "The shop's server does not answer" | Wait a moment and press **Retry**. Still there? Open the shop. Does it not open either? Call the person who looks after the server |
| "Not saved" | What you typed is kept. Check it and save again |
| "Your session has ended" | Sign in again. Check whether your last change was saved |
| The new admin does not open at all | Work in the old admin and report it |
