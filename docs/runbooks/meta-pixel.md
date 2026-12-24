# Meta Pixel and Conversions API (#558)

One-time setup per shop, in the client's own Meta Business account. Off until a pixel id is saved. Nothing here is client-specific.

## 1. In Meta Business settings
1. Create the dataset (pixel) and note its id, a number of about 15 digits.
2. Verify the shop's domain with the DNS TXT record Meta gives you.
3. Events Manager → the dataset → Settings: **leave Automatic advanced matching off.** On, the pixel would read email and phone fields from the shop's forms and send them itself. The shop already sends an order's email and mobile number, hashed, from its server, and the cookie banner and privacy page describe only that.
4. Leave automatic events (events without code) off too: the shop sends its own.
5. For server events, generate a Conversions API access token. Treat it as a password.

## 2. In the shop's admin
1. Check that the published privacy page names Meta (EN and বাংলা).
2. Settings → Integrations → Meta: save the pixel id, and the access token for server events.
3. The cookie banner now names Meta, and visitors who had accepted before are asked again once.

## 3. Check
On the live domain, press Accept, open a product and add it to the cart. Events Manager → Test events shows `PageView`, `ViewContent` and `AddToCart`; with a token saved, `AddToCart` shows as deduplicated. Nothing is sent from staging.

- If you saved a test event code for this, **clear it afterwards**: Meta wants it on test events only, not on live traffic.
- Before a shop takes online payments, make one paid sandbox order through each gateway. The gateway sends the shopper back with its own parameters in the address (`?status=…&tran_id=…`); check that the address loses them and that one `Purchase` follows on the order page.

## Naming campaigns
Use plain Latin letters, digits, spaces, `-`, `_`, `.`, `,`, `|` and `+` in campaign, ad set and ad names, up to 60 characters. Those names travel in the landing address (`utm_campaign=…`), and Meta gets that address. A name in Bangla, with another sign, or with a number that looks like a mobile number (10 digits starting with 13 to 19 are enough) switches the pixel off for that landing page.

## What is not sent, on purpose
- `Search`, `InitiateCheckout`, `AddPaymentInfo`, and anything on search, account, checkout, order tracking or shared package pages: Meta gets the page's address with every event.
- Events on an address with a parameter the shop does not know as harmless, such as the package builder with a saved package (`?p=`) or `/cart?skipped=`.

## Off
Remove the pixel id. The banner goes back to its earlier text and nothing of Meta loads.
