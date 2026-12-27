# Personal data requests: export and erase

**What it is:** the privacy page says a customer may ask what the shop holds about them and ask to have it deleted. Two staff actions answer that, on the customer's page in admin (Customers → open the customer → card **Personal data**). Security review finding M2 (issue 371).

**Who:** the **Owner** only. The server refuses every other role (403), whatever the admin shows. Every run is in the Activity log: `customer.data_export` and `customer.erase`, with the staff member, time and customer id. The log entry holds no name, phone, email or address.

## The customer's own request (issue 223)

A signed-in customer can ask for the deletion under **Profile & Security**. They confirm it with their password (or with their Google login when the account has no password), so that request does come from the account. It is only a request: **nothing is ever deleted automatically.**

- Staff see it in **Demand → Account deletion**, on the customer's page and in an email to the order-alert addresses. That email names nobody; it links to the customer's page.
- The customer can withdraw it until the erase. They get an email when it is received and one when it is done, only at a **confirmed** email address.
- The **Owner** finishes it on the customer's page: **Erase customer** (section 3), or **Close without deleting**, for example when the customer changed their mind on the phone. Closing sends no email: tell the customer yourself.
- Only open requests are stored. The Activity log keeps the history: `customer.deletion_request`, `.withdraw`, `.close` and `customer.erase`.

A request by phone or email is still possible. For that one, start with section 1.

## 1. Check who is asking

Do this before either action. A wrong erase cannot be undone, and an export sent to the wrong person is a data leak.

1. The request must come from the customer's own email address or phone number as saved on the account (reply to their email, or call the saved number back).
2. Search **Customers** by the phone and by the email. A shopper who ordered as a guest and later made an account has **more than one customer record** (Medusa keeps a guest record per checkout email). Handle each record that belongs to the person.
3. Before you erase, search **Orders** by the customer's phone and email too. Type the number there as 01XXXXXXXXX, without +880, spaces or dashes: otherwise the list stays empty although there are orders. Found an order? Open the order, then its customer, and compare again there: an order that was sent to somebody else shows that person's name and phone. Do the steps for each customer record that belongs to this person, and only for those. Compare the name, phone and email each time. Not sure about one? Do not touch it. This search also finds the orders of a record that was deleted from the list.
4. After the erase, search **Orders** again by phone and email, with the phone number as 01XXXXXXXXX. An order still comes up? Compare the name and address:
   - It belongs to somebody else, for example a family member with the same number: leave it alone.
   - It belongs to this person: open its customer and do the steps for that record too.
   - It belongs to this person, but the order has no customer (ordered without an account and without an email): the Owner erases it on the page of the order, see "An order without a customer record" below.

## 2. Export (access request)

**Export customer data (JSON)** downloads `customer-<id>.json`: the customer record, sign-in logins (phone or email), saved addresses, orders (number, date, status, email, items, amounts, delivery and billing addresses), reviews and questions (those staff deleted too, marked `deleted_at`), whether staff blocked the account from reviews and questions (`review_blocks`), the notes they wrote when asking for a return (`return_notes`), what staff wrote to them about a return (`return_messages`), what staff entered about their parcels, internal notes too (`parcel_events`; read them before you send the file: they are staff's own words), stock alerts, price alerts, product requests and contact tickets (ticket number, topic, message, file name, locale, status, date; not the file and not its storage key). An alert or request sent from an account belongs to that account only. What a guest sent is found by its email or phone; contact tickets never have an account, and builder leads ("Book site survey", "Talk to an engineer", issue 610) have only a mobile. **An email or phone that another customer record has too, or a phone in another customer's saved address or on the address of an order that is not this customer's, does not count:** what is found only by that one is left out. When such an entry has an email that is another customer's, it is that customer's, also with this customer's phone.

Send the file to the customer by the channel you checked in step 1. Do not keep extra copies.

## 3. Erase (deletion request)

**Erase customer**, type `ERASE`, confirm. It is refused while one of the customer's orders is neither delivered (or collected) nor cancelled: erasing the address would stop the delivery. Finish or cancel those orders first. It is also refused for up to a minute while an email to the customer is being sent ("An email is being sent, try again in a minute"): wait, then press it again. The same goes while the customer is placing an order.

**Online payments.** The erase is refused for 24 hours after the customer started an online payment that has no answer yet, also when the cart was then ordered with cash on delivery. It is also refused as long as online money of this customer is not settled: of a cancelled order, without an order, or paid twice; and while a refund is open or nobody knows whether it was sent. The message names the order. Settle it in the list at the top of Orders → Order queue (`docs/runbooks/online-payments.md`), then you can erase. A new payment can take 15 minutes to appear there. A payment that could not be saved in the shop has no record here, so the erase cannot see it: it is only in the merchant panel and the log.

**Time limit.** If one step takes longer than 20 seconds, the erase is stopped and nothing is erased. Try again later; if it happens again, tell the developer.

**Erase remaining data.** On a customer who was erased before, the button has this name. Use it after a restored backup, when an order still came in for the customer, or when the shop has since learned to erase more. **After the update with this button, erase every customer who was erased with an older version once more:** Settings → Activity log, record type `customer`, the lines `customer.erase`: **Details** has a link to the customer's page (or to an order, when the record was deleted).

**Deleting from the menu is refused (issue 2010).** Medusa's own **Delete** on a customer's page answers every role with a message and deletes nothing: it would leave the details on the orders. Use **Erase customer**, and only when the customer asked for it. A double or a test customer stays in the list.

**A customer who was deleted from the list before that** has no page any more. The Owner opens any of their orders: the card **Personal data** is there, with the same export, the same checks and the same erase for all of their orders. A deleted customer without an order has no card anywhere: ask the developer, who calls the same erase route (`POST /admin/customers/<id>/erase`) with the customer's id.

**An order without a customer record (issue 2059).** Somebody who orders without an account and without an email has no customer page. On the page of such an order the Owner has the card **Personal data** with **Erase this order's personal data**:

1. Compare the name, phone and address on the order with the person who asks.
2. The card lists other orders with the same mobile, with name and city. The shop cannot know whether they are the same person's: they are never erased together. Open and compare each one, and erase it on its own page only when it belongs to this person. Look in **Drafts** as well: draft orders with the same mobile are not listed.
3. Read what is still open and confirm as for a customer. The same refusals apply: order not finished, online money or a refund not settled, a payment started in the last 24 hours, a message being sent.
4. Look in **Demand** for messages, requests and alerts with this mobile. They do not belong to an order and stay. There is no tool yet to clear a single one (issue #2040).

The erase clears the same fields as a customer's, on this order, its checkout cart, deliveries, returns, claims and exchanges, and in the log of the emails and texts sent about it. The number, products and amounts stay. The order gets an empty customer record without a name, email or mobile, which stays in the customer list. Its page has **Erase remaining data**, for example after a restored backup from after the erase. Was the backup made before the erase? Then the order has no record again: erase it on its page once more. The Activity log line is `customer.erase` with the order's id under **Details** (`order_id`).

The card lists what is still open. Read it before you erase:

- **Open returns, products under warranty, amounts still to be paid, refunds to check** do not stop the erase, but you have to tick that you have read them. "Refund to check" also names online money that no order counts; "Paid, no order" is a payment without an order. Online money that is not settled does stop the erase, see "Online payments" above. Settle them first where you can: after the erase you have no name or number to reach the customer.
- When no email can be sent to the customer, the card asks you to **note their mobile number** before you erase. When their email address was never confirmed, the dialog says so: **tell them before you erase**, their contact details are gone afterwards.
- **Other records with the same email or mobile**, for example a guest order's. It may also be another person's who shares the number, for example in a family. A record that has this mobile only in a saved address or on its order is listed too. Erase one only when it belongs to the same person: that one first, on its own page, and this one last, because the list is gone afterwards. A record that was deleted from the list is there too, with a link to its newest order.
- **What the erase leaves because another record or order has the same email or mobile**, with the number of contact messages, builder requests, product requests, alerts, the log of sent emails and old checkout addresses. These have no account, so the shop cannot know whose they are. A mobile counts as another person's when it is on another customer record, in their saved addresses or on the current address of an order that is not this customer's; earlier versions of an order's address do not count. This is counted only before the erase. The other record may be somebody else's, for example in the same family: settle it with support before you erase, see "Entries that two customers share" below. Only when it is certain that both records belong to the same person, for example an account and a guest order, erase the other one first: then these are deleted together with this one. You have to tick that support knows and has saved the list (only the card asks for this tick, the server does not: whoever calls the erase route by hand checks it themselves); the confirm window names the entries once more.

If the customer withdrew the request, or sent one after you opened the page, the erase is refused and nothing changes. Reload the page and look again.

### Entries that two customers share

For support, when the card says that the erase leaves something and the other record is another person's. **When the card names a number above zero: no erase before the list is saved (steps 1 to 3).** Afterwards the shop has no email or number of this customer any more, so nobody can find these entries.

1. Take the customer's id (`cus_…`) from the address of their page, or for a deleted customer from the Activity log or the order. Set `P`, `V` and `dc()` as in [README.md](README.md) and list the entries. This only lists, it changes nothing:

   ```sh
   dc run --rm --no-deps medusa-server medusa exec ./src/scripts/shared-personal-data.js cus_…
   ```

   One line per entry: kind, id, date and a number or type. It shows no names, numbers, addresses or messages. Keep the list on the server; do not paste it into an issue, a chat or an email.
2. Decide with the Owner, entry by entry. The Owner looks up messages, builder requests, product requests and alerts in **Demand** by their number or date and compares the name and the text. If that does not settle it, they ask the customer, at the email or number that was checked in section 1. **Not sure? The entry stays.** The log of sent emails and old checkout addresses have no page in admin: when nothing else shows whose they are, they stay.
3. Save the list, with a mark at the entries that are this customer's, in a file on the shop's server, in the home folder of the account you signed in with, for example `~/erase-cus_….txt`. Not in the repository or its folder on the server, and with no name, email or mobile added. **You, who made the file, delete it** as soon as its entries are cleared; make a note for yourself, nothing else reminds you.
4. **There is no tool yet to clear a single entry (issue #2040).** Do not clear them with SQL typed by hand on a live shop. Until the tool is there, those entries stay, on the list of step 3. The Owner tells the customer which ones are still to follow, and then erases the customer. Closed messages and builder requests are erased automatically 24 months after closing.

### What the erase does

All of the following happens in one database transaction (all or nothing). Running it again is safe and changes nothing more.

If the shop was put back on v0.35.2 or older for a while: that version does not remove staff's message to the customer about a return. After going forward again, run the erase again for everyone erased in that time.

| Where | What happens | Kept, and why |
|---|---|---|
| Customer record | Name, email, phone and company removed; marked `erased_at` | The record itself, because orders point to it. It shows as a nameless customer. |
| Saved addresses | Emptied and deleted | Nothing |
| Sign-in | Login (phone / email) and its password deleted; the customer can no longer sign in, and a device that is still signed in is signed out with its next click | Nothing. A new account with the same number is a new customer. |
| Orders | Email removed; delivery and billing address, also every earlier version from before staff corrected it: name, phone, company, street, postcode removed. The checkout note, the customer's reason for cancelling, staff notes, the notes of confirmation calls and any extra field staff added are removed. The change history keeps what was changed, when and by whom, not the old and new text | Order number, date, items, prices, discounts, delivery fee, payments and totals (accounts and tax records, refunds, warranty claims). City, district and country stay: they set the delivery charge and the sales area in reports, and do not identify a person on their own. Of a confirmation call and a cancel: the outcome, the time and who |
| Returns, exchanges, order edits | The note on each, the customer's and any staff wrote, and staff's message to the customer about it, removed | The return, its items, reason and amounts |
| Courier deliveries | The delivery address copied onto each shipment emptied the same way | Tracking numbers, courier, dates |
| Carts | Email, addresses and the checkout note removed. A cart that is not an order yet is closed | Cart lines (stock and sales reports) |
| Payments | The email and customer details the shop hands to a payment provider removed | Amounts, status, references and the provider's own data (section 4) |
| Emails sent | The recipient address on each sent-email record replaced, also when an order had another email than the account | Template, the order or alert id and the send status |
| Emails the person stopped (review requests, price and stock alerts) | Nothing | A hash of the address and the topic, only so that no such email is sent to them again. The export lists the topics and dates |
| Reviews and questions | The public name ("Rahim U.") removed: they show without a name ("Customer" in admin). Ones staff had deleted, and a block on the account, are removed completely | The text, rating and staff answers: product content other shoppers rely on, no longer linked to a name |
| Stock alerts, price alerts | Email and phone replaced with `erased@erased.invalid`, waiting alerts cancelled | The rows, so the Demand board still counts how many people asked for a product |
| Product requests | Name, phone, email, the customer's note and staff call notes removed | Product, quantity, date and status (demand counts) |
| The customer's open deletion request | Deleted | The entry in the Activity log (customer id only) |
| Contact tickets | Name set to `Erased`; phone, email, order number, message and staff note removed. The private file is deleted after the transaction. If the file storage does not answer, the shop keeps the file on a list and tries again every hour until it is gone; Settings → System status shows files that wait for more than a day | Ticket number, topic, status and date. The emailed copy in the shop inbox is a separate copy |
| Builder leads | Name set to `Erased`; mobile, area, note and staff note removed | Request number, type, preferred date, the package, status and date. The emailed copy in the shop inbox is a separate copy |

## 4. Not changed by the erase action (and why)

- **Activity log (audit).** Append-only by design (a database trigger refuses changes); it is the record of who did what. Customer and order changes are logged with field names only, never values. A staff note and the note of a confirmation call are logged as "written, when and by whom", without the text.
- **Payment records** at the gateway and the payment rows in the shop (bKash / SSLCOMMERZ references, which may include the payer's number or email). They are needed to reconcile and refund. The gateways keep their own copies under their own rules.
- **Notes on a refund**, typed by staff: part of the payment record. Write no name or number in them.
- **Backups.** Encrypted database backups in R2 keep the old data until they expire (see `infra/README.md` §4). The erase is not re-run on restore: if a backup older than the erase is ever restored, erase the customer again.
- **After a restore** the data from before stays on the server for a few days, as a database named `medusa_before_<time>`, or `medusa_restore_<time>` when the old data was put back. The erase does not reach them. Look for them on the server (`dc exec postgres psql -U postgres -l`, helper `dc`: [README.md](README.md)) and delete them as in [restore.md](restore.md), step 9.
- **Emails already delivered** (in the customer's and the shop's mailboxes) and the email provider's sending log (Brevo: delete the contact there by hand if they are listed).
- **A contact ticket or builder lead sent under another mobile or email, or by a guest with no customer record.** The erase finds these only by the customer's own email and phone (a mobile is matched in any form: 01…, +880…), and only when no other customer record has the same one and no saved address or order of somebody else has the mobile, so any other entry stays. In **Demand → Tickets** and **Leads**, search for the mobile or email the person gives and confirm with them that the entry is theirs. The screen changes only the status and the staff note, so it cannot clear the entry's personal fields. There is no tool for that yet (issue #2040): write down the entry's id for support, and tell the customer that it is still to follow. Closed tickets and leads are also erased automatically 24 months after closing.
- **The emailed copy of a contact message** stays in the shop's inbox. Delete it by hand. The ticket stored in the shop, and its private file, are cleared by the erase when the email or phone matches.

## 5. After the erase

When the customer had sent a request from their account, the shop emails them that it is done, and the card says whether that email was sent. **If it says that the email was not confirmed as sent, or that there was no address, tell the customer by hand**: use the phone number or email you noted before the erase. The shop does not have it any more.

After any other erase, reply to the customer once the last search in **Orders** (section 1, step 4) is done: the data of their account is deleted, what is kept and why (the "Kept" column above, in short: orders and amounts for the accounts, review text without their name), and what is still to follow, such as an order without a customer record or an entry on the list of section 3.
