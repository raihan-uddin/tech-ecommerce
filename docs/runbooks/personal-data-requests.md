# Personal data requests: export and erase

**What it is:** the privacy page says a customer may ask what the shop holds about them and ask to have it deleted. Two staff actions answer that, on the customer's page in admin (Customers → open the customer → card **Personal data**). Security review finding M2 (issue 371).

**Who:** the **Owner** only. The server refuses every other role (403), whatever the admin shows. Every run is in the Activity log: `customer.data_export` and `customer.erase`, with the staff member, time and customer id. The log entry holds no name, phone, email or address.

## 1. Check who is asking

Do this before either action. A wrong erase cannot be undone, and an export sent to the wrong person is a data leak.

1. The request must come from the customer's own email address or phone number as saved on the account (reply to their email, or call the saved number back).
2. Search **Customers** by the phone and by the email. A shopper who ordered as a guest and later made an account has **more than one customer record** (Medusa keeps a guest record per checkout email). Handle each record that belongs to the person.

## 2. Export (access request)

**Export customer data (JSON)** downloads `customer-<id>.json`: the customer record, sign-in logins (phone or email), saved addresses, orders (number, date, status, email, items, amounts, delivery and billing addresses), reviews and questions (those staff deleted too, marked `deleted_at`), whether staff blocked the account from reviews and questions (`review_blocks`), the notes they wrote when asking for a return (`return_notes`), what staff wrote to them about a return (`return_messages`), stock alerts, price alerts, product requests and contact tickets (ticket number, topic, message, file name, locale, status, date; not the file and not its storage key). Alerts and requests are found by the account and by its email and phone. A contact ticket has no account, so it is included only when its email or phone matches. Builder leads ("Book site survey", "Talk to an engineer", issue 610) have only a mobile, so they are included when the customer's phone matches.

Send the file to the customer by the channel you checked in step 1. Do not keep extra copies.

## 3. Erase (deletion request)

**Erase customer**, type `ERASE`, confirm. It is refused while one of the customer's orders is neither delivered (or collected) nor cancelled: erasing the address would stop the delivery. Finish or cancel those orders first.

All of the following happens in one database transaction (all or nothing). Running it again is safe and changes nothing more.

If the shop was put back on v0.35.2 or older for a while: that version does not remove staff's message to the customer about a return. After going forward again, run the erase again for everyone erased in that time.

| Where | What happens | Kept, and why |
|---|---|---|
| Customer record | Name, email, phone and company removed; marked `erased_at` | The record itself, because orders point to it. It shows as a nameless customer. |
| Saved addresses | Emptied and deleted | Nothing |
| Sign-in | Login (phone / email) and its password deleted; the customer can no longer sign in | Nothing. A new account with the same number is a new customer. |
| Orders | Email removed; delivery and billing address: name, phone, company, street, postcode removed | Order number, date, items, prices, discounts, delivery fee, payments and totals (accounts and tax records, refunds, warranty claims). City, district and country stay: they set the delivery charge and the sales area in reports, and do not identify a person on their own. |
| Returns | The note on each return, the customer's and any staff wrote, and staff's message to the customer about it, removed | The return, its items, reason and amounts |
| Courier deliveries | The delivery address copied onto each shipment emptied the same way | Tracking numbers, courier, dates |
| Carts | Email and addresses removed | Cart lines (stock and sales reports) |
| Emails sent | The recipient address on each sent-email record replaced | Template, the order or alert id and the send status |
| Emails the person stopped (review requests, price and stock alerts) | Nothing | A hash of the address and the topic, only so that no such email is sent to them again. The export lists the topics and dates |
| Reviews and questions | The public name ("Rahim U.") removed: they show without a name ("Customer" in admin). Ones staff had deleted, and a block on the account, are removed completely | The text, rating and staff answers: product content other shoppers rely on, no longer linked to a name |
| Stock alerts, price alerts | Email and phone replaced with `erased@erased.invalid`, waiting alerts cancelled | The rows, so the Demand board still counts how many people asked for a product |
| Product requests | Name, phone, email, the customer's note and staff call notes removed | Product, quantity, date and status (demand counts) |
| Contact tickets | Name set to `Erased`; phone, email, order number, message and staff note removed. The private file is deleted after the transaction | Ticket number, topic, status and date. The emailed copy in the shop inbox is a separate copy |
| Builder leads | Name set to `Erased`; mobile, area, note and staff note removed | Request number, type, preferred date, the package, status and date. The emailed copy in the shop inbox is a separate copy |

## 4. Not changed by the erase action (and why)

- **Activity log (audit).** Append-only by design (a database trigger refuses changes); it is the record of who did what. Customer and order changes are logged with field names only, never values, so it holds no customer details.
- **Payment records** at the gateway and the payment rows in the shop (bKash / SSLCOMMERZ references, which may include the payer's number or email). They are needed to reconcile and refund. The gateways keep their own copies under their own rules.
- **Backups.** Encrypted database backups in R2 keep the old data until they expire (see `infra/README.md` §4). The erase is not re-run on restore: if a backup older than the erase is ever restored, erase the customer again.
- **After a restore** the data from before stays on the server for a few days, as a database named `medusa_before_<time>`, or `medusa_restore_<time>` when the old data was put back. The erase does not reach them. Look for them on the server (`dc exec postgres psql -U postgres -l`, helper `dc`: [README.md](README.md)) and delete them as in [restore.md](restore.md), step 9.
- **Emails already delivered** (in the customer's and the shop's mailboxes) and the email provider's sending log (Brevo: delete the contact there by hand if they are listed).
- **A contact ticket or builder lead sent under another mobile or email, or by a guest with no customer record.** The erase finds these only by the customer's own email and phone (a mobile is matched in any form: 01…, +880…), so such an entry is cleared by hand. In **Demand → Tickets** and **Leads**, search for the mobile or email the person gives and confirm with them that the entry is theirs. The screen changes only the status and the staff note, so ask the developer to clear the entry's personal fields (the same fields as in section 3). Closed tickets and leads are also erased automatically 24 months after closing.
- **The emailed copy of a contact message** stays in the shop's inbox. Delete it by hand. The ticket stored in the shop, and its private file, are cleared by the erase when the email or phone matches.

## 5. After the erase

Reply to the customer that their data is deleted, and list what is kept and why (the "Kept" column above, in short: orders and amounts for the accounts, review text without their name).
