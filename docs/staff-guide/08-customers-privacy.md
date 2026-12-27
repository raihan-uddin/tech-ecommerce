# 8. Customers and privacy requests (গ্রাহক ও গোপনীয়তা)

[এই পেজটি বাংলায় পড়ুন](bn/08-customers-privacy.md)

## Find a customer

Where: **Customers**. Search by name, phone or email. The page of a customer shows the orders, the addresses and a summary.

Some roles see at most 50 customers on a page, and only the first 200. That is on purpose. Search for the person instead.

## The customer summary

The card **Customer summary** shows how many orders the customer placed, the total spent, what is paid so far, returns, cancelled orders and more. Cancelled orders and drafts do not count in the money.

You see only what your role may see.

Does the customer have many cancelled orders or returns? Phone them before you send a parcel with cash on delivery.

## The customer forgot the password

**The account has an email address:** the customer presses **Forgot password?** on the sign-in page of the shop and gets a link by email. The link works once, for 30 minutes.

**Somebody asks about an order?** Hang up and call the number saved on the account or the order yourself. Only then tell them about it.

**The account has only a phone number:** the Owner can send the customer a link that adds an email address. After that, **Forgot password?** works for them too. Only the Owner sees the card for this. You have another role? Ask the Owner, and do not promise the customer anything.

1. Hang up and call the number saved on the account yourself. Somebody who calls you is not enough: only then do you know who it is. Do not tell a caller anything about orders or addresses before that.
2. Do a second check. Let the customer describe a recent order, and do not give any details yourself. Or they show an ID with the name on the account in the showroom.
3. Open the customer and find the card **Forgot the password, no email**. Tick **I called the number of this account myself and spoke to the customer** and choose the **Second check** you did.
4. Type the customer's email address and read it back to them, letter by letter. Choose the language of the email and press **Send the link**.
5. Tell the customer: open the link within 30 minutes and enter the mobile number you sign in with. Is it not in the inbox? Look in the spam folder.
6. The email address shows on the page of the customer as soon as they have done that. Not there yet? Reload the page. Then call the saved number once more and tell them that the address was added.
7. The customer presses **Forgot password?** on the sign-in page of the shop and chooses a new password.

**Do not send a link** when the account has no orders and no name, or when the saved number is lost or no longer theirs. Then you cannot confirm who it is: tell nothing and change nothing.

What the customer can still do:

- They can still order without an account.
- They can make a new account with **another** mobile number and an email address. The old number is refused, because it already has an account. Their old orders do not appear in the new account.

**The customer contacts us again, because the page did not add the email:**

- The link no longer works: the 30 minutes are over, or a wrong number was entered too often. Do both checks again and send a new link. Does the admin say that no more links can be sent today? Try again tomorrow.
- The address is already used by another account: ask for a different address and send a new link. Tell nothing about the other account.

**The customer says that they did not add the email address?** Tell our support at once. Only support can undo it: the admin has no button for it. Have ready:

- the customer id: open the customer's page; it is the part that begins with `cus_` in the link at the top of the browser;
- when the email address appeared: in **Settings → Activity log**, the line `customer.email_changed` of this customer;
- what the customer said.

Never change an account because somebody asks for it by phone.

Tip: ask customers to give an email address when they register.

## Someone does not want review or alert emails

Every such email has a link that stops them. Does the link not work, or does the person ask you to do it?

1. Open **Customers** and find **Stop review and alert emails** below the list.
2. Type the email address exactly as it stands in the "To" line of the email they got. The person does not need an account.
3. Read the address back to the person. A wrong address stops the emails of somebody else.
4. Tick only what they asked to stop: **Review requests**, **Price and back-in-stock alerts**, or both.
5. Did you tick the alerts? Then alerts that were set without signing in are cancelled, and nobody can bring them back. Tell the person first.
6. Press **Stop these emails**.

Emails about orders and the account still go out. You cannot turn the emails on again: only the person can, in their own account.

The Owner, Manager, Order manager, Sales / Showroom and Developer / our support can do this.

## Privacy requests (Owner only)

A customer may ask for a copy of their data, or ask you to delete it. Answer every request. The page `docs/runbooks/personal-data-requests.md` says exactly what is deleted and what is kept.

**Does the request come by phone or email? First check who is asking.** Reply to the email saved on the account, or call the saved phone number back. Never use a number or an address that the person gives you now. Write down who asked, how and when.

Then search **Customers** by phone and by email. Somebody who also ordered without an account can be in the list more than once. Before you erase, search **Orders** by the customer's phone and email too. Type the number there as 01XXXXXXXXX, without +880, spaces or dashes: otherwise the list stays empty although there are orders. Found an order? Open the order, then its customer, and compare again there: an order that was sent to somebody else shows that person's name and phone. Do the steps for each customer record that belongs to this person, and only for those. Compare the name, phone and email each time. Not sure about one? Do not touch it.

**The customer can also ask in their own account**, under Profile & Security. You see these requests in **Demand → Account deletion** and on the page of the customer. For this one account you need not check who is asking: they confirmed it with their password or Google login. For any other record or order with the same phone or email, first check who it belongs to, as described above: somebody can register with a phone number that is not theirs. Nothing is deleted by itself, and the customer can still withdraw it. Did they change their mind? Press **Close without deleting** in the card **Personal data**. Confirm with **Close request**. No email is sent, so tell the customer yourself.

**A copy of the data**

1. Open the customer and find the card **Personal data**.

   ![The card Personal data with its two buttons](img/08-personal-data-en.webp)

2. Press **Export customer data (JSON)**. A file is downloaded.
3. Send it to the email or phone number that you checked.
4. Delete the file from your computer.

**Delete the data**

Do not use **Delete** in the menu of the customer for this: the admin refuses it, and nothing is deleted. Use **Erase customer**.

Does the customer also want a copy? Make and send it first.

1. Write down the customer's phone number and email address. The shop does not have them any more afterwards.
2. Open the customer and read the card **Personal data**. Is an order still open? Finish or cancel it first. The button stays grey until then.
3. Read the notes on the orders. They are deleted too, so first settle what you still need them for.
4. Does the card say **These stay after the erase**? Tell our support first. Tick **I have told support about the entries that stay, and support has saved the list.** only after support has said that the list is saved. Does the card list open returns, amounts or products under warranty? Settle what you can. Then tick **I have read these points and want to erase anyway.**
5. Press **Erase customer**. Does the window say that no email will be sent, and have you not told the customer yet? Then press **Cancel**, tell them, and press **Erase customer** again.
6. Is this the right customer? Type `ERASE` and press **Erase**. **This cannot be undone.**
7. Did the customer send a message through the contact form or the builder? A copy is in the shop's inbox. Delete that email by hand.
8. Search **Orders** again by phone and email, with the phone number as 01XXXXXXXXX. An order still comes up? Compare the name and address:
   - It belongs to somebody else, for example a family member with the same number: leave it alone.
   - It belongs to this person: open its customer and do the steps for that record too.
   - It belongs to this person, but the order has no customer (ordered without an account and without an email): open the order. The card **Personal data** is on its page, below the order's details. It lists other orders with the same mobile: these may be someone else's, and they stay as they are. Press **Erase this order's personal data**, type `ERASE` and press **Erase**. This covers only this order: repeat it for each order without a customer that belongs to this person.
9. Tell the customer that the data of their account is deleted. If they asked in their own account, the shop sends the email itself: the card says whether it was sent. If not, tell them yourself. Is something from step 4 still with our support? The email does not say that. Tell the customer yourself that we are still checking some data, but not what it is: it may belong to somebody else.
10. Delete your note from step 1. Is our support still checking something? Then delete it when that is done and the customer knows.

**Say what stays:** orders and amounts for the accounts, the text of reviews without the name, the records of the payment company, notes on refunds, and old backups until they expire.

**The admin refuses?** Then nothing was deleted. Read the message. Mostly it is enough to wait: a minute while the customer is ordering or an email is being sent, 24 hours after an online payment was started. Does it speak of online money or a refund that is not settled? Settle that first in **Orders → Order queue**, then erase.

**Erase remaining data:** a customer who was erased before has this button. The shop now deletes more than it used to. Press it once for every customer you erased before this button was there. You do not need to know who they are: they were all erased once already.

1. Open **Settings → Activity log** and type `customer` in **Record type**.
2. Look for the lines with `customer.erase`. Press **Details**, then **Open customer**. Does it say **Open an order of this customer**? Press that: the card **Personal data** is on the page of the order.
3. Is the button **Erase remaining data** there? Does the card list open points or entries that stay? Do step 4 above first. Then press the button, type `ERASE` and press **Erase**. The button stays there afterwards. Once for each customer is enough.
4. Is there no link? Tell our support.

Exports and deletions are written in the Activity log, without personal details.

## Never

- Never copy customer lists to your own phone, a chat or your own email.
- Never send an exported customer list by chat.
- Never keep a downloaded file longer than you need it.
