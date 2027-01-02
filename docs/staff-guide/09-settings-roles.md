# 9. Settings and staff roles (সেটিংস ও রোল)

[এই পেজটি বাংলায় পড়ুন](bn/09-settings-roles.md)

Mostly for the Owner and the Manager. Where: **Settings**. Only the Owner can change settings. The Manager and Accounts can look at them.

## Business & legal

**Settings → Business & legal** has tabs. Each part has its own **Save** button. Fill every tab before opening the shop.

![The page Business & legal with its tabs](img/09-business-en.webp)

| Tab | What to set |
|---|---|
| Business details | Shop name, address (English **and Bangla**), phones, email, opening hours and map link if you have them, legal numbers when you have them |
| Order alerts | The email addresses that get an email about new orders, cancellations and return requests, contact messages, product requests and builder requests (one per line, up to 10). Only the Owner can change the addresses |
| Stock | When "Low stock" shows, the Notify me and Request switches, where sold out products show ([chapter 2](02-stock.md)) |
| Pricing | The minimum margin, as a percentage of the selling price: with 10% and a cost price of ৳900, the lowest price is ৳1,000. With 0%, the lowest price is the cost price. Only the Owner can set a price below the lowest price, with a reason. Only the Owner can change the minimum margin |
| Quotations | How many days after a quotation expires its share link still opens. Empty = links do not end by themselves |
| VAT | The VAT rate, and whether prices already include it. Ask your accountant first. Orders already placed do not change. A saved rate counts for new carts; an order from a cart that was already open can still have the old VAT, or none, on its invoice. So save a rate at a quiet hour, and check the invoice of a test order from a new cart |
| Delivery | Free delivery above an amount (empty = off) |
| Payments | The order and the names of the payment methods, from and up to which amount each one shows, for which districts, and the customer fee for online payment (percent). You can also let unpaid pickup orders be cancelled after some hours (empty = never) |
| Couriers | The tracking link of each courier. Only the Owner can change the links |
| Integrations | Email sending (Brevo key, sender and **live** mode), Google Analytics, payment companies, couriers and Cloudflare Access |

**Delivery charges** (inside and outside Dhaka) are not here. They are under **Settings → Locations & Shipping**: open your showroom, find the delivery option and press **Edit prices** in its menu. There are two columns, **Price BDT** and **Price Bangladesh**. Type the same number in both and press **Save**. If they differ, the website and checkout both use **Price Bangladesh**, and **Settings → Business & legal**, tab **Delivery**, tells you so. **Never leave a box empty**: without a price customers cannot choose that delivery. Do not add a price that depends on the order amount here: the website cannot show it. For free delivery use the tab **Delivery** only.

Bangla address fields start empty: until you fill them the Bangla shop shows the English address. A web address in the showroom address here, or in the shop's name under **Settings → Store**, must be the shop's own.

**Keys and passwords** go only into the Integrations cards. They are stored scrambled and never shown again. An empty key box keeps the saved key; **Remove key** deletes it (cancel it at the provider too). Never send them by chat or email.

**To stop offering bKash, Nagad or SSLCOMMERZ**, switch off **Show at checkout** on its card in **Settings → Business & legal → Integrations**. Customers who have already started to pay can still finish. You can't take it out of a region under **Settings → Regions**, or delete a region that has it.

## Theme & layout

**Settings → Theme & layout:** logos, colours, the block at the top of the home page, the header, the home page layout and the sign-in page. Only the Owner can change it.

1. Choose the look.
2. Press **Save draft**. Customers see nothing yet.
3. Press **Preview draft** and look at the shop, also on a phone.
4. Write a short **Version note**, for example "Eid colours". Without it, **Publish** stays grey.
5. Press **Publish**. Every customer sees it within a minute.

Not happy? In the list of versions, choose an older one and press **Roll back**. Every customer sees it within a minute, and a saved draft stays. The last 20 versions are kept. A version whose logo was deleted cannot come back.

## Notifications

**Settings → Notifications:** the words of the emails that the shop sends. An empty box keeps the built-in text. Keep the words in curly brackets, such as `{order_no}`: the shop puts the real number there. A web address in a message must be on the shop's own website; for a parcel or a product use the link in curly brackets, such as `{tracking_url}` or `{product_url}`, if the “Variables” line of that message has it. Look at the preview before you save. SMS and push are not connected yet: switching one on sends nothing.

## Staff and roles

**Settings → Roles & staff.** The Owner can do everything here. The Manager can only invite people, and only as Sales / Showroom or Warehouse / Stock.

### Invite someone

1. Press **Invite staff**.
2. Type the person's own email. Use named accounts only. No shared logins.
3. Pick **one role**. The window shows what the role can and cannot do.

   ![The window Invite staff with a role chosen, and what this role can and cannot do](img/09-invite-en.webp)

4. Sales / Showroom and Warehouse / Stock also need a showroom or warehouse.
5. Press **Send invite**.

The email has a link that works once, for one day. **Waiting invites** lower on the page shows who has not accepted yet: **Resend** sends a new link, **Cancel invite** stops it. If no email arrives, press **Copy link** under **Waiting invites** and send it yourself, only to that person. You see this button for the invites whose role and location you may give yourself.

**Cloudflare Access** (the email code before the admin login): once *Integrations → Cloudflare Access (staff sync)* is saved (only the Owner can change it), inviting someone lets their email through automatically. Without the sync, add the email by hand (`docs/runbooks/cloudflare-access.md`).

### Someone cannot sign in

- **Locked after wrong passwords:** the list says **Sign-in locked** or **Locked on some networks** beside the person. The lock ends by itself after 15 minutes. The Owner can press **Unlock**. A new password with **Reset** also ends the lock, if the shop's email works. First ask the person if it was really them. If it was not, somebody is guessing the password: tell them to choose a new one.
- **Forgot password:** they press **Reset** on the sign-in page and get an email that works once, for 15 minutes.
- Passwords need at least 12 characters. Common passwords and the last 5 are refused.

### Two-factor authentication

With two-factor authentication you sign in with your password and a code from an app on your phone. Everyone can set it up: open your profile, find **Two-factor authentication**, and press **Enable**.

1. Scan the picture with an authenticator app on your phone.
2. Type the 6 numbers from the app and press **Confirm**.
3. You now see ten **recovery codes**. Keep them in a safe place, not on the same phone. Then press **Complete**. Did the window close before you saved the codes? Press **Disable**, type a code from the app, and set it up again.

From now on the admin asks for a code after your password. We advise this for the Owner.

**Require it for a role** (Owner only): in the *Roles* list, switch on **Two-factor required** for the roles that must sign in with a code. It is off for every role at first. Tell the people first: at their next click they are taken to their profile to set it up, and unsaved work may be lost. Remind them to keep the recovery codes. For the Owner role you can switch it on only after you have set it up yourself.

**Phone lost?** Press **Use a recovery code** at sign-in and type one of the ten codes. **Each code works once, and you cannot make new ones without the app.** So do not stop there:

1. The same day, ask the Owner to remove your two-factor setup. You are signed out everywhere.
2. Sign in with your password and set it up again on the new phone.

No codes either? The Owner does the same for you.

**For the Owner:** first speak to the person yourself, by phone or face to face. Then press the button with the three dots beside their name, and **Remove two-factor setup**.

**You are the only Owner?** Nobody in the shop can remove your setup. Tell the lead developer at once, before you run out of codes. Tell them also if you have no codes left. It is better to have a second Owner, see below.

### Change a role, or switch an account off

- **Change role:** press the button with the three dots beside the person, then **Change role**.
- **When someone leaves, the same day:** switch their account off here. They are signed out everywhere at once, and the invites they sent are cancelled. With the Cloudflare sync, this also takes their email out of Cloudflare Access; without it, remove it there by hand too.
- Answers they gave to customer questions under their own name keep showing that name on the product pages (and to Google). To take the name off: *Reviews & questions → Questions*, type their name in the search box, and choose **Answer as: The shop** on each answer.
- The last active Owner cannot be switched off or demoted.
- **Have two Owners.** The second one can press **Unlock** for you and help when your phone is lost. Nobody can be invited as Owner: invite the person with another role first, then use **Change role**.
- **Roles made by the shop** (the *Roles* list lower on the page): … → *Duplicate* copies a role under a new name; then … → *Change permissions* switches each permission on or off. When you save, it counts at once for everyone with that role. The Owner and Developer roles cannot be duplicated. These can never be given to a role made by the shop: refunds, cost price changes, customer and activity log exports, managing staff accounts and roles, inviting staff, and changing the Builder rules. A role that may edit products changes a price only with *Change selling prices*, and the stock settings of a product (whether stock is counted, orders without stock, the linked stock item) only with *Adjust and count stock*. *Change selling prices* is also needed to switch between *Metre* and *Piece* in the card *Sold by*. The same rules apply to a product import; how to import is in [chapter 3](03-products.md#add-or-change-many-products-with-a-csv-file). Two roles cannot have the same name. A copy of Sales / Showroom or Warehouse / Stock still needs a showroom or warehouse for each person. A role can be deleted when nobody has it and no invite with it is waiting. The default roles cannot be changed or deleted; *Reset to default* gives one its default name and permissions again.
- **Our own support account** (Developer role) is off. When you want our help, press **Give support access** next to it, choose 1, 24 or 72 hours and write the reason (no customer names, phone numbers or addresses). It ends by itself. To end it at once, press **End now** in the same place and confirm.
  - Support can see orders, customers and cost prices, and change products, prices, stock, orders and pages. It can never give refunds or manage staff accounts.
  - Extra rights (integration keys, shop settings, exporting customers) are off. Tick one only when the problem needs it. It ends with the access.
  - What support changes in the admin is marked **Support access** in the activity log. Choose *Support access only* there to see it. Changes to pages are not in the log yet.
- The **door fields** of a product (locks, exit buttons, terminals) can be changed only by roles that may change the Builder rules: the Owner and our support. Everyone else sees them but cannot change them, also not with a CSV file. The same goes for the names and options of these fields on the **Spec attributes** page. A role made by the shop can never have this right.

## Activity log

**Settings → Activity log:** who changed what and when (prices, stock, orders, settings, roles). Owner, Manager and Accounts can open it. Check it when something changed and nobody knows why.

- Choose what changed, or a date at **From** and **To**. **Details** shows the value before and after.
- Every Owner gets an email, usually within 20 minutes, when one of these changes: the shop's phone numbers, WhatsApp, email addresses, map link or social links, a courier's tracking link, a message (its words, or whether it is sent), the order alert addresses, or a payment gateway or the email service under **Integrations** (on, off, test mode or its keys; a key is never shown). It says who changed what. Did nobody in the shop do this? First switch that account off under **Roles & staff**. Is it your own? Then press **Reset** on the sign-in page and choose a new password. Does no reset email arrive? Ask another Owner to switch your account off, or call our support. After that, put the settings right. While the shop's email is off or in test mode, no email goes out: it comes when email works again, with what changed in the last 30 days.
- Somebody who is no longer an Owner, or whose Owner account is switched off or deleted, gets a short email about it.
- **Export CSV** saves the list that you see as a file. Only the Owner and Accounts can do this.
- Orders, products and stock pages have a **History** card with their own last 20 changes.
- Nobody can change or delete an entry. Keys and passwords are never shown in it.

## Sign-in log

**Settings → Sign-in log:** who signed in to the admin, and who tried. Only the Owner can open it. Look here when an account was locked, or when you think someone else used it.

- Choose a person at **Who**, or what happened. **Not a staff account** shows tries with an email address that no staff member has; the log does not say which address was typed.
- Press a name to open that person in **Roles & staff**: there you can unlock or switch off the account.
- The IP address and the device are a hint, not a proof: several people can share one internet connection.
- An entry is deleted after 180 days. Passwords and codes are never in it.

## System status

**Settings → System status:** open it when something in the shop does not work. Owner, Manager and Accounts can see it. It checks again every minute.

- Each part says **Works**, **Doesn't work**, **Not set up** or **Not known**. "Doesn't work"? Wait a few minutes. If it stays, tell the developer.
- **Emails waiting:** the shop sends these again by itself, for up to 12 hours.
- **Emails not sent:** these are not tried again. Look at the orders of those days and call the customers who need to know something.
- **Two-factor sign-in** (only the Owner sees it) says **Key is set** or **Key is missing**. While it is missing, nobody can set up two-factor authentication: tell the developer.
- **Test mode** beside the email service means that no customer gets an email. The Owner sets it to live under **Business & legal → Integrations**.

## Taking the shop offline for a short time

Only the lead developer can show the "we are back soon" page. Ask when you need it (for example a big import).
