# 8. Customers and privacy requests (গ্রাহক ও গোপনীয়তা)

## Customers

Where: **Customers**. Search by name, phone or email. A customer page shows their orders and addresses.

- Customers sign in with a **phone number** (01XXXXXXXXX) and a password. Their email is optional.
- **Forgotten password:** the customer uses *Forgot password* on the shop and gets an email link. If the customer has **no email** on file, check who they are at the showroom (ask something only they know, or ask to see ID), add an email to their account, and then they use *Forgot password*.
- Roles that cannot export customers see at most 50 rows a page. That is on purpose.

### Customer summary

On a customer page, the card **Customer summary** (below the Medusa sections) shows the customer at a glance: number of orders, total spent, paid so far, average order, last order date, cancelled orders, returns, open quotations, open installation requests, active alerts, reviews and wishlist items.

- Money counts placed orders only. Cancelled orders and drafts are left out.
- Many cancelled orders or returns is a reason to phone before sending a cash-on-delivery parcel.
- You see only what your role may open: order figures need *View orders*; quotations, requests and alerts need the *Notify me alerts and product requests* permission.

### Stop review and alert emails

Every review request and every price or back-in-stock alert email has a link that stops them. If someone asks you to do it, or their link no longer works:

1. Open **Customers** and go to **Stop review and alert emails** below the list.
2. Type the email address exactly as it stands in the "To" line of the email they got, including any "+" part (`name+shop@…` and `name@…` are two different addresses here). The person does not need an account. Read it back to them: a wrong address stops the emails of someone else.
3. Tick only the kinds of email they asked to stop. Stopping alerts also cancels alerts set without signing in; they cannot be brought back. Tell the person this first.
4. Press **Stop these emails**.

Emails about orders, parcels, passwords and quotations still go out. You cannot turn the emails on again: the person does that in their account, once its email is confirmed. The Activity log shows that you did it, without the address. You can do this for 30 addresses an hour; if someone goes over that, the owner gets an email. Your role needs *View customers* and *Create phone and showroom orders*.

## Privacy requests

A customer may ask for a copy of what the shop holds about them, or ask you to delete it. Your privacy page promises this, so answer every request. Only the **Owner** can do it. Full steps and what is kept: `docs/runbooks/personal-data-requests.md`.

**A request from the customer's account.** Customers can ask for the deletion themselves under *Profile & Security*. You see it in **Demand → Account deletion**, and the customer's page says so too. Nothing is deleted by itself. They have confirmed it with their password or Google login, so you can skip step 1. To say no, or when they changed their mind, the Owner presses **Close without deleting** and tells the customer.

1. **Check who is asking.** The request must come from the email or phone saved on the account (reply to that email, or call that number back). A shopper who also ordered as a guest may have more than one customer record: handle each one. Write down who asked, how and when.
2. **Open the customer** (Customers, search by phone and email), find the card **Personal data**. `[screenshot]`
3. **Copy request:** press **Export customer data (JSON)**. Send the downloaded file to the customer by the channel you checked in step 1. Do not keep extra copies.
4. **Delete request:** press **Erase customer**, type `ERASE` and confirm. It cannot be undone. It is refused while an order is still open (not delivered and not cancelled): finish or cancel it first. It also waits while the customer is ordering or paying online, or paid without an order; the message says what to do. The card also lists open returns, products under warranty, unpaid amounts and refunds to check: settle them if you can, then tick the box to go on. Note the customer's phone number before you erase. Your notes on the customer's orders are deleted too, so settle first what you still need them for.
5. **Reply** to the customer: their data is deleted, and what is kept and why (orders and amounts for the accounts, review text without their name). After a request from their account the shop emails them, but only to a confirmed email address. If the dialog says that no email will be sent, tell them **before** you erase.

What the erase does not touch: the activity log, payment records at the payment company, old backups, emails already delivered, and the copy of a contact message in the shop's inbox. Delete that inbox copy by hand. The stored ticket and its private file are removed.

Both actions are written in the Activity log without any personal details.

## Never

- Never copy customer lists into a personal phone, chat or email.
- Never send an export file by chat. Export files are private and expire.
- Delete downloaded exports when you are done.
