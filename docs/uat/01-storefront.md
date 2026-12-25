# UAT scripts: the shop (customer side)

Plan, variables and severity rules: [README.md](README.md). `{SHOP}` is the shop address, `{CLIENT}` the client name.

Tester: ________ Date: ________ Device and browser: ________________ Language: EN / বাংলা

Result column: write **Pass**, **Fail** (plus bug number) or **Blocked**.

Use test data only: your own test phone number (format 01XXXXXXXXX), a test email you can read, a made-up address.

---

## S1. Browse and search

| No.   | Step                                                                                | Expected                                                                                                                                  | Result |
| ----- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| S1.1  | Open `{SHOP}`.                                                                      | The home page loads in a few seconds. The {CLIENT} logo, name, menu, hero banner and product rows show. No broken pictures.               |        |
| S1.2  | Look at the footer and the header contact details.                                  | Phone, email and address match what the shop entered in admin. Nothing looks like a placeholder or "example".                             |        |
| S1.3  | Open the main menu and choose a category (for example CCTV cameras).                | The category page opens with products, a product count and filters.                                                                       |        |
| S1.4  | Tick one filter (for example a brand, then a resolution).                           | The list shortens. The count changes. The filter shows as a chip you can remove.                                                          |        |
| S1.5  | Remove the chip.                                                                    | The full list returns.                                                                                                                    |        |
| S1.6  | Change the sort order (price low to high).                                          | Prices go up from the top.                                                                                                                |        |
| S1.7  | Go to page 2 of a long category.                                                    | Page 2 shows different products. The back button returns to page 1.                                                                       |        |
| S1.8  | Type a product name in the search box (a name you know exists).                     | Suggestions appear while typing. Pressing Enter shows a results page with that product on top.                                            |        |
| S1.9  | Search a model number, then a word with a spelling mistake.                         | The model finds its product. The misspelt word still finds close matches or says clearly that nothing was found.                          |        |
| S1.10 | Search for something that does not exist ("zzzzqq").                                | A "nothing found" message with a way forward (try another word, browse categories). No error page.                                        |        |
| S1.11 | Open a brand page from the menu or footer.                                          | Only that brand's products show.                                                                                                          |        |
| S1.12 | Find one product in stock, one low stock and one out of stock.                      | Each shows the right badge. The out of stock one cannot be added to the cart.                                                             |        |

## S2. Product page

| No.   | Step                                                                                                                  | Expected                                                                                                                      | Result |
| ----- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| S2.1  | Open a product that has a photo.                                                                                      | Title, brand, price in ৳, stock badge, photo gallery, Add to Cart and Buy Now buttons show.                                   |        |
| S2.2  | Click through the photos and zoom one.                                                                                | The gallery changes the big photo. Zoom opens and closes.                                                                     |        |
| S2.3  | Read the **Specs** area (key specs and the specification tab).                                                        | Spec rows are present and make sense for the product (for example resolution, lens). No empty labels.                         |        |
| S2.4  | Read the description and features.                                                                                    | Text reads well, in the shop's own words, with no leftover template text.                                                     |        |
| S2.5  | Look at the delivery card. Change the delivery area between Dhaka and outside Dhaka.                                  | The fee follows the area (as set in admin). Pickup is shown as free.                                                          |        |
| S2.6  | Open a product that has **bulk prices** (the test lead tells you which one). Open the Bulk Pricing tab.               | A table shows "from quantity" and "price each". Prices go down as quantity goes up.                                           |        |
| S2.7  | Add that product with a bulk quantity (for example 5) to the cart.                                                    | The cart shows the lower bulk price for that line.                                                                            |        |
| S2.8  | On a product with a price and in stock, use "Notify me when the price drops to". Enter a lower price and a test email. | A thank-you message shows. No error.                                                                                          |        |
| S2.9  | Try a price at or above the current price.                                                                            | A clear message says the price must be lower.                                                                                 |        |
| S2.10 | Open the **Reviews** tab.                                                                                             | Approved reviews and the rating summary show, or a friendly "no reviews yet".                                                 |        |
| S2.11 | Write a review (rating, text, name). Submit.                                                                          | A message says it will show after the shop checks it. It does not show on the page yet. (You approve it in A7.)               |        |
| S2.12 | Open the **Questions** tab and ask a question.                                                                        | Same: accepted, waits for the shop.                                                                                           |        |
| S2.13 | Open an out of stock product. Use **Notify me** with your test email.                                                 | Accepted. The page does not offer Add to Cart.                                                                                |        |
| S2.14 | Open a "call for price" product (if the shop has one).                                                                | The page says to call. It has no Add to Cart.                                                                                 |        |
| S2.15 | If the shop added a video or "Frequently bought together" to this product, use them.                                  | The video plays only after you tap it. "Add All to Cart" adds the items shown.                                                |        |

## S3. Cart and coupon

| No.  | Step                                                                                         | Expected                                                                          | Result |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------ |
| S3.1 | Add two different products. Open the cart.                                                   | Both lines show with picture, price and quantity. The cart count in the header is right. |        |
| S3.2 | Change a quantity to 3, then remove the other product.                                       | Totals update at once and are correct (check with a calculator).                  |        |
| S3.3 | Enter a wrong coupon code.                                                                   | A clear message that the code is not valid. The total does not change.            |        |
| S3.4 | Enter a valid test coupon (the test lead gives you one; see A6).                             | The discount shows as its own line and the total drops.                           |        |
| S3.5 | Remove the coupon.                                                                           | The total returns to the earlier amount.                                          |        |
| S3.6 | Enter a coupon that needs a minimum order while the cart is below it (if one exists).        | A message says the minimum amount.                                                |        |
| S3.7 | Close the browser tab and reopen `{SHOP}`.                                                   | The cart is still there.                                                          |        |
| S3.8 | On a product sold by the metre (a cable), try a quantity below the minimum.                  | The shop corrects it or explains the minimum.                                     |        |

## S4. Checkout (cash on delivery and showroom pickup)

Do S4.1 to S4.9 once for **home delivery with cash on delivery**, then S4.10 to S4.15 for **showroom pickup** and the rest.

| No.   | Step                                                                                           | Expected                                                                                                                  | Result |
| ----- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| S4.1  | With items in the cart press Checkout.                                                         | Checkout opens with steps and an order summary.                                                                           |        |
| S4.2  | Press the final button with every field empty.                                                 | Each missing field is named. Nothing is sent.                                                                             |        |
| S4.3  | Enter a wrong phone number (for example 12345).                                                | A message asks for a valid Bangladeshi mobile number.                                                                     |        |
| S4.4  | Fill in: name, your test phone, test email, address, district, area.                           | The form accepts it. The delivery fee appears and matches the area (inside or outside Dhaka).                             |        |
| S4.5  | Choose **Cash on Delivery**.                                                                   | It is selected. No payment is taken now.                                                                                  |        |
| S4.6  | Check the order summary.                                                                       | Items, quantities, subtotal, delivery fee, discount (if any) and total are correct.                                       |        |
| S4.7  | Place the order.                                                                               | You land on the order confirmation page with an order number.                                                             |        |
| S4.8  | Check your test email inbox (and spam).                                                        | An order confirmation arrives with the same number and items, in the language you used.                                   |        |
| S4.9  | Press the browser Back button on the confirmation page.                                        | You are not asked to pay again. The cart is empty.                                                                        |        |
| S4.10 | Add a product and go to checkout again. Choose **Pickup from showroom**.                       | The delivery fee becomes free. Delivery address fields are not required. The showroom address is shown.                   |        |
| S4.11 | Choose pay at showroom and place the order.                                                    | Order confirmed. The page says to collect it at the showroom.                                                             |        |
| S4.12 | Check the email.                                                                               | The email arrives and talks about pickup, not delivery.                                                                   |        |
| S4.13 | If online payment is switched on: pay with the gateway's **test** account. Then try cancelling at the gateway. | Paid: the order is confirmed. Cancelled: you return to checkout with a "Payment failed" message and your cart kept. (Skip if no gateway is on.) |        |
| S4.14 | Put the last unit of a limited-stock product in your cart, ask a colleague to buy it first, then place your order. | The shop refuses politely or removes it. It never takes an order it cannot fill.                                          |        |
| S4.15 | Place one order as a **guest** (not signed in) and one signed in.                              | Both work. The signed in one appears in your account (S6).                                                                |        |

## S5. Order confirmation and tracking

| No.  | Step                                                                                         | Expected                                                                                      | Result |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| S5.1 | On the confirmation page of an S4 order, read it.                                            | Shows the order number, items, total, delivery or pickup, payment method and the next step.   |        |
| S5.2 | Open **Track order** from the footer or menu. Enter the order number and your test phone or email. | The order status shows (processing at first).                                                 |        |
| S5.3 | Enter a wrong order number or phone.                                                         | A neutral "not found" message. It does not reveal whether the order exists.                   |        |
| S5.4 | After the staff do A1 (pack, ship with a tracking number), refresh the tracking page.        | The status moves to shipped with the courier name and tracking number.                        |        |
| S5.5 | After staff mark it delivered (or collected), refresh.                                       | Status shows delivered.                                                                       |        |
| S5.6 | Download the invoice for your order (from the order page).                                   | The invoice shows the right items and totals, and the shop's name and address.                |        |

## S6. Account

| No.   | Step                                                                                    | Expected                                                                                                | Result |
| ----- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| S6.1  | Open Register. Fill in name, test phone (01XXXXXXXXX), test email and a password.       | The account is created and you are signed in.                                                           |        |
| S6.2  | Register again with the same phone.                                                     | A message says the number is already used.                                                              |        |
| S6.3  | Sign out. Sign in with the phone number and password.                                   | You are signed in.                                                                                      |        |
| S6.4  | Sign in with a wrong password five times in a row.                                      | After repeated failures a message says to wait. It does not say which part was wrong.                   |        |
| S6.5  | Use **Forgot password** with your test email.                                           | An email with a reset link arrives. The link sets a new password. The old password no longer works.     |        |
| S6.6  | Open **My orders**.                                                                     | The S4 orders show with status. Open one: items, address and total are right.                           |        |
| S6.7  | Open **Addresses**, add one, edit it, delete it.                                        | Each change saves.                                                                                      |        |
| S6.8  | Open **Profile**. Change your name.                                                     | It saves. The email is shown but cannot be changed here.                                                |        |
| S6.9  | Open **Price & Stock Alerts**.                                                          | The Notify me and price alerts you made while signed in are listed. Cancel one. It disappears.          |        |
| S6.10 | Send a quote request or "Request this product" (if the shop offers it), then open **Quotations**. | The request is listed with its status.                                                                  |        |
| S6.11 | While signed out, open `{SHOP}/account/orders` directly.                                | You are sent to sign in. You never see another person's orders.                                         |        |
| S6.12 | Open **Profile**, go to **Ask us to delete your account** and send the request with your password. Then press **Withdraw request**. | The card shows the date and says nothing has been deleted yet. After withdrawing, the form is back and the account works as before. | |

## S7. Bangla (`/bn`)

Open `{SHOP}/bn`. The language switch in the header changes between English and বাংলা.

| No.  | Step                                                                         | Expected                                                                                                                         | Result |
| ---- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| S7.1 | Open `{SHOP}/bn`.                                                            | The page is in Bangla: menu, buttons, footer, prices with ৳ and Bangla numerals. The layout is not broken.                        |        |
| S7.2 | Switch language with the header switch on a category page.                   | You stay on the same page, in the other language.                                                                                |        |
| S7.3 | Repeat S1.8 (search) in Bangla.                                              | Search works. The results page is in Bangla.                                                                                     |        |
| S7.4 | Open a product in Bangla.                                                    | Buttons, labels and tabs are in Bangla. If the product text itself is only in English there is a short notice; that is expected. |        |
| S7.5 | Do a full COD checkout on `/bn` (S4.1 to S4.7).                              | Every label, error message and the confirmation page are in Bangla. The email is in Bangla.                                      |        |
| S7.6 | Read three pages (Delivery, Terms, About) in Bangla.                         | The Bangla reads naturally. A Bangla speaker on the team marks any wrong or odd wording as a bug (Medium).                       |        |
| S7.7 | Look for English words left in the Bangla pages (buttons, errors, empty states). | Only brand names, model numbers and units stay in English.                                                                       |        |

## S8. Phone (run S1 to S6 once on a phone first)

| No.  | Step                                                                           | Expected                                                                     | Result |
| ---- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ------ |
| S8.1 | Open the shop on your phone, held upright.                                     | No sideways scrolling. Text is readable without zooming.                     |        |
| S8.2 | Use the phone menu (the menu icon).                                            | It opens, you can open a category and close it.                              |        |
| S8.3 | Open filters on a category page (the Filter button).                           | A filter panel opens full screen. You can apply and close it.                |        |
| S8.4 | Check that buttons are easy to press (Add to Cart, quantity, Checkout).        | No button is too small or hidden behind another element.                     |        |
| S8.5 | On a product page, scroll down.                                                | A bar with the price and Add to Cart stays at the bottom.                    |        |
| S8.6 | Open the cart and go through checkout using the phone keyboard.                | The phone number field shows the number keypad. The form fits the screen.    |        |
| S8.7 | Turn the phone sideways.                                                       | The page still works.                                                        |        |
| S8.8 | Tap the shop's phone number in the header or footer.                           | Your phone offers to call the shop number.                                   |        |
| S8.9 | Switch off Wi-Fi and use mobile data. Open the home page.                      | It shows in a reasonable time (under about 5 seconds).                       |        |

## S9. Desktop

| No.  | Step                                                                                     | Expected                                                                    | Result |
| ---- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| S9.1 | Open the shop on a laptop in a full-size window and in a half-size window.               | The layout adapts. Nothing overlaps or runs off the screen.                 |        |
| S9.2 | Use only the keyboard (Tab key) to reach search, a product and Add to Cart.              | You can reach and use each one and always see where you are.                |        |
| S9.3 | Use the main menu with the mouse.                                                        | Menus open on hover or click and close when you move away.                  |        |
| S9.4 | Repeat the home page and a checkout in a second browser (for example Chrome and Edge).   | The same result.                                                            |        |

---

All steps run? Yes / No. Failed steps and bug numbers: ____________________

Tester signature: ________________ Date: __________
