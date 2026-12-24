# 9. Settings and staff roles (সেটিংস ও রোল)

Mostly for the owner and the manager. Where: **Settings**.

## Business & legal

**Settings → Business & legal** has tabs. Fill every one before opening the shop. `[screenshot]`

| Tab | What to set |
|---|---|
| Business details | Shop name, address (English **and Bangla**), phones, email, opening hours and map link if you have them, legal numbers when you have them |
| Order alerts | The email addresses that get a "new order" email |
| Stock | Low stock threshold, Notify me and Request switches |
| VAT | VAT on or off and the rate |
| Delivery | Fees (inside Dhaka and outside), free delivery above an amount (empty = off) |
| Payments | The customer fee for online payment (percent), if online payment is on |
| Couriers | Courier booking from the admin (off at launch) |
| Integrations | Transactional email (Brevo key, sender and **live** mode), Google Analytics 4 id, payment company keys. Only the Owner can change the email, payment and courier cards |

Bangla address fields start empty: until you fill them the Bangla shop shows the English address.

**Keys and passwords** go only into the Integrations cards. They are stored scrambled and never shown again. An empty key box keeps the saved key; **Remove key** deletes it (cancel it at the provider too). Never send them by chat or email.

## Theme & layout

**Settings → Theme & layout:** choose the colour palette and the home page hero (a, b or c). Publishing needs the right permission. It goes live at once.

## Staff and roles

**Settings → Roles & staff** (Owner).

- **Invite** a person with their own email and pick **one role**: Owner, Order manager, Content & SEO, Writer and so on. `[screenshot]`
- The person gets an **invite email** with a link (it works once; **Resend** sends a new one). If no email arrives, Settings → Users → Invite → … → *Copy invite link* and send it yourself.
- **Cloudflare Access** (the email code before the admin login): once *Integrations → Cloudflare Access (staff sync)* is saved (only the Owner can change it), inviting someone lets their email through automatically. Without the sync, add the email by hand (`docs/runbooks/cloudflare-access.md`).
- **When someone leaves, the same day:** switch their account off here. With the sync, this also takes their email out of Cloudflare Access; without it, remove it there by hand too. Answers they gave to customer questions under their own name keep showing that name on the product pages (and to Google). To take the name off: *Reviews & questions → Questions*, type their name in the search box, and choose **Answer as: The shop** on each answer.
- **Forgot password:** staff use *Forgot password* on the admin sign-in page and get an email link that works once, for 15 minutes.
- The last active Owner cannot be switched off or demoted.
- **Roles made by the shop** (the *Roles* list lower on the page): … → *Duplicate* copies a role under a new name; then … → *Change permissions* switches each permission on or off. When you save, it counts at once for everyone with that role. The Owner and Developer roles cannot be duplicated. These can never be given to a role made by the shop: refunds, cost price changes, customer and activity log exports, managing staff accounts and roles, and inviting staff. Without *Change selling prices*, a role cannot save a price anywhere, and cannot import products. Two roles cannot have the same name. A copy of Sales / Showroom or Warehouse / Stock still needs a showroom or warehouse for each person. A role can be deleted when nobody has it and no invite with it is waiting. The default roles cannot be changed or deleted; *Reset to default* gives one its default name and permissions again.
- Our own support account (Developer role) stays switched off. You switch it on for a support session and off afterwards.
- Use named accounts only. No shared logins.

## Activity log

**Settings → Activity log:** who changed what and when (prices, stock, settings, roles). Check it when something changed and nobody knows why. Keys and passwords are never shown in it.

## Taking the shop offline for a short time

Only the lead developer can show the "we are back soon" page. Ask when you need it (for example a big import).
