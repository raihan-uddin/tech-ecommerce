# UAT scripts: the admin (staff side)

Plan, variables and severity rules: [README.md](README.md). `{ADMIN}` is the admin address, `{SHOP}` the shop address.

Tester: ________ Role used: ________________ Date: ________ Browser: ________________

Result column: write **Pass**, **Fail** (plus bug number) or **Blocked**.

Sign in at `{ADMIN}`: first the Cloudflare code sent to your email, then your own admin login. Never share a login. Use test products and test orders only; do not change real prices without asking.

---

## A1. Order handling

Needs the orders from S4 (one COD delivery order and one pickup order). Menu: **Orders**, and **Orders → Order queue**.

| No.   | Step                                                                                                    | Expected                                                                                                     | Result |
| ----- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------ |
| A1.1  | Open **Order queue**.                                                                                   | The new test orders show, newest first, with customer, area, items, total, payment and status "New".         |        |
| A1.2  | Use the filters: payment method, delivery or pickup, district, dates.                                   | The list narrows each time and returns when you clear them.                                                  |        |
| A1.3  | Open the COD delivery order.                                                                            | The order page shows items, address, phone, payment (COD) and the totals the customer saw.                   |        |
| A1.4  | In the **COD confirmation call** box, record a call: choose a result, write a note, **Save call**.      | It saves. The queue shows the call result for that order.                                                    |        |
| A1.5  | Create the fulfilment (pack the order) on the order page. Or tick the order in the queue and press **Mark packed**. | The status becomes "Packed".                                                                       |        |
| A1.6  | In **Courier booking (manual)** pick a courier, type a test tracking number, press **Mark as shipped**. | The status becomes "Shipped". The tracking number shows. The customer gets a shipped email.                  |        |
| A1.7  | Open the customer's tracking page (S5.4).                                                               | It shows the courier and tracking number.                                                                    |        |
| A1.8  | Mark the order delivered. In the **Cash on Delivery money** box press **Cash received**.                | The order shows delivered and paid. The box warns that this cannot be undone here.                           |        |
| A1.9  | Open the pickup order. Mark it ready for pickup (if offered), then collected. Record the **Showroom payment**. | The status moves to delivered (collected) and paid. The customer gets a "ready" email.                |        |
| A1.10 | Tick two orders and press **Print invoices**.                                                           | One printable file opens with an invoice for each, with the right items, VAT lines (if set) and shop details. | |
| A1.11 | Open the invoice of one order in Bangla (if the order language is Bangla).                              | The invoice is in Bangla.                                                                                    |        |
| A1.12 | Cancel a new test order that has not been packed.                                                       | The status shows "Cancelled". The customer gets a cancelled email. Stock goes back.                          |        |
| A1.13 | Press **Export CSV** in the queue (only if your role allows).                                           | A file downloads. A role without permission does not see the button or gets a clear refusal.                 |        |
| A1.14 | Check the order alert email to the shop (set in Settings, Order alerts).                                | The shop's alert address received a "new order" email for the test orders.                                   |        |

## A2. Stock count

Menu: **Inventory → Stock count**. Use a copy of the sheet; change only test numbers.

| No.  | Step                                                                                  | Expected                                                                                                | Result |
| ---- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| A2.1 | Press the button to download the count sheet (CSV template).                          | A CSV file downloads with products, SKUs and current stock.                                             |        |
| A2.2 | Open it in Excel. Change the count for three products. Save as CSV (not .xlsx).       | The file keeps its columns.                                                                             |        |
| A2.3 | Upload the file.                                                                      | A preview lists each change (old number, new number, difference). Nothing is applied yet.               |        |
| A2.4 | Upload a file with a wrong SKU, a negative number or a letter in a count.             | The preview names the bad rows and does not apply them.                                                 |        |
| A2.5 | Apply the good file and confirm.                                                      | A success message with the number of products changed.                                                  |        |
| A2.6 | Open one product on the shop.                                                         | Its stock badge matches the new count (in stock, low or out of stock) within a minute.                  |        |
| A2.7 | Put a product at 0, then set it back above 0.                                         | Shop shows out of stock, then in stock again. Anyone who used Notify me gets a back-in-stock email.     |        |
| A2.8 | Check **Settings → Activity log**.                                                    | The stock change is recorded with who and when.                                                         |        |

## A3. Product edit (including Product details and the Featured switch)

Menu: **Products** and open a test product.

| No.   | Step                                                                                                          | Expected                                                                                                 | Result |
| ----- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| A3.1  | Open a product. Change the title slightly and save.                                                           | Saved. The shop shows the new title within a minute. The old address still works (it redirects).         |        |
| A3.2  | Change the price of the variant and save.                                                                     | The shop shows the new price. Anyone with a matching price alert gets one email.                         |        |
| A3.3  | Open the card **Model, warranty and key specs**. Fill model number, warranty (months), features, key specs. Save. | Saved. The product page shows the warranty, features and specs.                                      |        |
| A3.4  | Switch **Show first in Featured on the home page** on. Save. Open the shop home page.                         | The product shows in the Featured row (allow up to a minute). Switch it off: it leaves the row.          |        |
| A3.5  | Sign in with a Writer or Content & SEO user and open the same product.                                        | The Featured switch is not available to this role (or refuses). Descriptive fields can be edited.        |        |
| A3.6  | Upload a real photo to the product. Then switch "No real photo yet" off.                                      | The photo shows on the shop.                                                                             |        |
| A3.7  | On the variant open **Bulk prices**. Add "from 5, price each" lower than the normal price. Save.              | The shop shows a Bulk Pricing tab. The cart charges the lower price from 5 units. Remove the rows: tab disappears. | |
| A3.8  | Add a YouTube link (video) and "bought with" product handles if you have them.                                | The video and the "Frequently bought together" box show on the product page.                             |        |
| A3.9  | Open **Products overview** and **Brands**.                                                                    | The lists load. Search finds a product and a brand.                                                      |        |
| A3.10 | Mark a product "Discontinued by the maker" and save.                                                          | The shop shows a discontinued note and does not sell it.                                                 |        |
| A3.11 | Create a new test product (title, price, SKU, stock, photo, category, brand). Publish.                        | It appears on the shop in its category and in search (allow a few minutes for search).                   |        |
| A3.12 | Unpublish the test product.                                                                                   | It disappears from the shop. Its old address shows "not found".                                          |        |

## A4. Categories and filter pages

Menu: **Products → Categories**, open a category.

| No.  | Step                                                                                              | Expected                                                                                       | Result |
| ---- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| A4.1 | Edit the category's text (the intro under the product list) and save.                             | The shop's category page shows the text.                                                       |        |
| A4.2 | Open the **Filters** card of the category. Switch a filter on or off and save.                    | The shop's category filters follow.                                                            |        |
| A4.3 | In **Brand pages for Google** add a page (a brand in this category) with an intro in English and Bangla. | The page opens on the shop (for example `/cctv-camera/<brand>`) with the intro. It lists only that brand. |  |
| A4.4 | Delete that page.                                                                                 | Its address now goes to the category page (a redirect appears in **Redirects**).               |        |
| A4.5 | Hide a test category in the category tree.                                                        | It leaves the shop menu.                                                                       |        |

## A5. Flash deals

Menu: **Pricing** (price lists).

| No.  | Step                                                                                                                        | Expected                                                                                          | Result |
| ---- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| A5.1 | Create a price list, type Sale, start now, end tomorrow. Add one test product with a lower price. Set it Active.            | Saved.                                                                                            |        |
| A5.2 | In the **Flash deal** card switch on "Show as flash deal". Set a quantity (for example 2). Save.                            | The deal shows on `{SHOP}/deals` and on the product with the lower price.                         |        |
| A5.3 | Buy 2 of the product on the shop (COD).                                                                                     | The deal price applies. After the quantity is ordered the deal price is gone and the normal price returns. | |
| A5.4 | Cancel that order in admin.                                                                                                 | The deal price comes back (the quantity is freed).                                                |        |
| A5.5 | Set the list inactive or end it.                                                                                            | The deal leaves `/deals` and the product returns to the normal price.                             |        |
| A5.6 | Try to create a flash deal for one customer group.                                                                          | Not allowed. Only a list for every shopper can be a flash deal.                                   |        |

## A6. Coupons (Promotions)

Menu: **Promotions**.

| No.  | Step                                                                                                    | Expected                                                                           | Result |
| ---- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| A6.1 | Create a promotion with code `TEST10`, 10 percent off the order. Save and set it active.                | It is listed as active.                                                            |        |
| A6.2 | On the shop apply `TEST10` (S3.4).                                                                      | 10 percent comes off. Totals are right.                                            |        |
| A6.3 | In the **Minimum order** card set a minimum of 5000 taka and save.                                      | A cart under 5000 is refused with a clear message (S3.6). Above 5000 it works.     |        |
| A6.4 | Set a usage limit of 1 and use the code twice (two orders).                                             | The second use is refused.                                                         |        |
| A6.5 | Set an end date in the past, or make the promotion inactive.                                            | The code no longer works.                                                          |        |
| A6.6 | Check that an order with the coupon shows the discount in admin and on the invoice.                     | Same amounts as the customer saw.                                                  |        |

## A7. Reviews and questions moderation

Menu: **Reviews** (page "Reviews & questions").

| No.  | Step                                                                          | Expected                                                                                          | Result |
| ---- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| A7.1 | Open the page. Find the review and the question you sent in S2.11 and S2.12.  | Both are listed as waiting.                                                                       |        |
| A7.2 | Approve the review.                                                           | It shows on the product page. The rating summary changes.                                         |        |
| A7.3 | Reply to the review as the shop.                                              | The reply shows under the review.                                                                 |        |
| A7.4 | Reject a second test review.                                                  | It never shows on the shop.                                                                       |        |
| A7.5 | Answer the question and approve it.                                           | Question and answer show on the product page.                                                     |        |
| A7.6 | Send a review whose text has code or a link (for example `<b>hi</b>`).        | It shows as plain text. Nothing runs. Staff see it as plain text too.                             |        |
| A7.7 | Check a role without the reviews permission.                                  | The page is not available to it.                                                                  |        |

## A8. Customers

Menu: **Customers**.

| No.  | Step                                                                                    | Expected                                                                                   | Result |
| ---- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| A8.1 | Search for the customer you registered in S6 by phone.                                  | The customer is found with their orders.                                                   |        |
| A8.2 | Add an email to a phone-only customer, then use Forgot password on the shop.            | The customer receives the reset email (this is how forgotten passwords are handled).       |        |
| A8.3 | Check the **Demand** page: Notify me sign-ups and requests.                             | The sign-ups from S2.13 and the request from S6.10 are listed. Change a status to "Called back". | |
| A8.4 | With a role that cannot export customers, open Customers.                               | The list is limited and there is no export.                                               |        |

## A9. Personal data export and erase

For privacy requests. Owner only: Customers, open the customer, card **Personal data**. How it works: [personal-data-requests.md](../runbooks/personal-data-requests.md). Use a test customer from S6 that has one order.

| No. | Step | Expected | Result |
| --- | --- | --- | --- |
| A9.1 | As a role that is not Owner (for example Order manager), open the test customer. | There is no Personal data card, or any attempt is refused. | |
| A9.2 | As the Owner, press **Export customer data (JSON)**. | A file `customer-<id>.json` downloads with the profile, logins, addresses, orders, reviews, alerts and requests of the test customer. | |
| A9.3 | Press **Erase customer** while the test customer still has an open order (not delivered, not cancelled). Type `ERASE`. | The erase is refused with a clear message. Nothing changes. | |
| A9.4 | Deliver (or cancel) the order (A1), then erase again with `ERASE`. | The erase works. The customer shows as nameless. | |
| A9.5 | Try to sign in on the shop as that customer. Search the old phone in admin. | Sign-in fails. The name, phone and email no longer appear on the customer, the order's addresses or the alerts. Order number, items and totals remain. | |
| A9.6 | Open **Settings, Activity log**. | The entries `customer.data_export` and `customer.erase` are there with who and when, and hold no name, phone or email. | |
| A9.7 | Run the erase a second time on the same customer. | It is safe and changes nothing more. | |
| A9.8 | A second test customer asks for the deletion under **Profile & Security**. Open **Demand → Account deletion** and the customer. | The request is listed. The card **Personal data** shows the date, and what is still open. The order-alert inbox got an email without the customer's name or number. | |
| A9.9 | With a delivered, unpaid order on that customer, look at **Erase customer** before and after ticking the box. | The button works only after the tick. The amount is shown. | |
| A9.10 | Erase. | The customer gets the "deleted" email and the card says it was sent. The request is gone from the list. | |

## A10. Redirects

Menu: **Redirects**.

| No.   | Step                                                                                       | Expected                                                                   | Result |
| ----- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------ |
| A10.1 | Add a redirect from `/old-test` to `/about`.                                               | Saved. After a minute, `{SHOP}/old-test` goes to the About page.           |        |
| A10.2 | Try a path without a leading slash or with a full web address.                             | A clear message says paths start with `/` and have no domain.             |        |
| A10.3 | Open `{SHOP}/bn/old-test`.                                                                 | The same rule covers the Bangla address.                                   |        |
| A10.4 | Delete the redirect.                                                                       | The old address shows "page not found" again.                              |        |
| A10.5 | Rename a product's address and open the old address.                                       | The old address redirects to the new one.                                  |        |

## A11. Staff, roles and activity log

Menus: **Settings → Roles & staff** and **Settings → Activity log**.

| No.   | Step                                                                                  | Expected                                                                                   | Result |
| ----- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| A11.1 | As Owner, invite a test staff user and give the Order manager role.                   | The user can sign in (after Cloudflare Access) and sees only the order-related menus.      |        |
| A11.2 | As that user, try to open Settings and the Activity log.                              | Not allowed or hidden. No cost price is visible anywhere.                                  |        |
| A11.3 | Switch the user off.                                                                  | They can no longer sign in.                                                                |        |
| A11.4 | Try to switch off the last Owner.                                                     | Refused.                                                                                   |        |
| A11.5 | Open the Activity log.                                                                | Your recent changes are listed (who, what, when). Passwords and keys are not shown.        |        |
| A11.6 | Open **Settings → Business & legal**. Check name, address (English and Bangla), phones, delivery fees, order alerts. | Everything is filled in correctly. The Bangla address fields are not empty.        |        |
| A11.7 | Open **Integrations → Transactional email**.                                          | The email key is saved and the mode is **live** on the production server.                  |        |

## A12. Price alerts and demand (admin side)

| No.   | Step                                                                                              | Expected                                                                                 | Result |
| ----- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| A12.1 | Lower the price of the product from S2.8 below the alert price.                                    | Within about ten minutes the test email receives one "price dropped" email, once only.   |        |
| A12.2 | Turn off the Notify me switch in **Settings → Business & legal → Stock**. Try S2.8 and S2.13.     | The forms are gone from the shop. Turn it back on afterwards.                            |        |

---

All steps run? Yes / No. Failed steps and bug numbers: ____________________

Tester signature: ________________ Date: __________
