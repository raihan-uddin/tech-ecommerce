# Analytics go-live: GA4, Meta Pixel + Conversions API, Merchant Center

For the owner. Do it once per shop (TMEBD and Arvex are separate installations with **separate accounts and IDs**; never reuse one shop's ID in the other). Nothing here is client-specific.

The code is already in the shop. Each platform stays **off until its ID is saved in the admin**, and comes on by itself a few minutes after you save it (no deploy). To switch one off again, empty its field and save.

| Platform | What you create | What you enter in the shop | Where |
|---|---|---|---|
| Google Analytics 4 | A GA4 property with one Web data stream | **Measurement ID** (`G-XXXXXXXXXX`) | Admin → Settings → Business & legal → Integrations → **Google Analytics 4** |
| Meta Pixel | A pixel (dataset) in Meta Events Manager | **Pixel ID** (15 or 16 digits) | … → Integrations → **Meta Pixel and Conversions API** |
| Meta Conversions API | An access token for that pixel | **Access token** (kept encrypted; shown as `••••1234` afterwards) | same card |
| Google Merchant Center | A Merchant Center account | **Nothing.** You give Merchant Center the shop's feed address | Merchant Center, not the shop |

IDs and tokens are entered in the admin only. **Never put them in the code, an issue, a PR or a chat:** the repository is public.

## What visitors are asked, and what runs when

| | No answer yet | Reject | Accept |
|---|---|---|---|
| **GA4** (owner decision 14 Dec 2026: Consent Mode for all) | Loads, **cookieless**: anonymous signals, no cookies | Same as no answer | Analytics cookies on. Ad signals stay off |
| **Meta Pixel** | **Nothing loads, nothing is sent** | Nothing; its cookies are removed | Pixel loads, sets `_fbp` (and `_fbc` after an ad click), sends events |
| **Meta Conversions API** (server) | Nothing | Nothing | Add to cart, leads and the purchase; the purchase carries the order's email and mobile number as SHA-256 hashes only |

- The banner names Meta as soon as a pixel ID is saved. A visitor who pressed Accept **before** that is asked once more: the earlier Accept was about Google Analytics only.
- Nothing runs on staging, previews or localhost, and never on the password-reset and email-confirmation pages.
- GA4 never gets a name, phone, email or address. The browser pixel does not either.
- Full list of what goes where: [privacy-data-map.md](../privacy-data-map.md) section 8.

**Before you save a Meta pixel ID:** check that the shop's published Privacy Policy names Meta and says that Meta also learns that a visitor sent a request or made an account, in English and বাংলা. Both shops' texts in the code do.

## 1. Google Analytics 4

Use the client's own Google account (the one that owns Search Console).

1. **analytics.google.com** → Admin → **Create → Property**. Name: the shop's name. Time zone **Bangladesh**, currency **Bangladeshi Taka (BDT)**.
2. Add a **Web** data stream with the shop's address (`https://<shop domain>`). Leave **Enhanced measurement** on, and inside it keep **"Page changes based on browser history events"** on: the shop relies on it for page views.
3. Copy the **Measurement ID**: Admin → Data collection and modification → **Data streams** → Web → the stream; it is in the first row (`G-…`).
4. Shop admin → Settings → Business & legal → **Integrations** → Google Analytics 4 → paste → **Save**.
5. Check: open the live shop in a private window. GA4 → Reports → **Realtime** shows the visit within a minute.

### Custom dimensions (once, about 5 minutes)

GA4 → Admin → Data display → **Custom definitions** → **Create custom dimension**. Scope **Event** for all of them. A standard property allows 50; data shows 24 to 48 hours after you create one, and not for earlier events.

| Dimension name | Event parameter | Used for |
|---|---|---|
| Hero segment | `hero_segment` | Home hero slides with an audience: `everyone`, `new`, `returning` |
| Hero variant | `hero_variant` | Home hero A/B test of the first slide: `a` or `b` |
| AI source | `ai_source` | Visits from AI answer engines: [ga4-ai-channel.md](ga4-ai-channel.md) |
| Page type, Metric name, Metric rating, Locale | `page_type`, `metric_name`, `metric_rating`, `locale` | Web Vitals: [ga4-web-vitals.md](ga4-web-vitals.md) (it also needs one custom metric) |

`hero_segment` and `hero_variant` ride on the `view_promotion` and `select_promotion` events of the home hero (issue 139, PR #1624: create the dimensions now, the data starts when that is released and a slide has an audience or a version B). To compare A and B: Explore → Free form, rows **Hero variant**, values **Event count**, filter Event name = `select_promotion` (and a second tab for `view_promotion`); add **Hero segment** as a second row to compare new and returning visitors. Visitors who did not accept cookies are all in `a`.

### What the shop sends to GA4

`view_item_list`, `select_item`, `view_item`, `add_to_cart`, `remove_from_cart`, `view_cart`, `begin_checkout`, `add_shipping_info`, `add_payment_info`, `purchase`, `search`, `sign_up`, `login`, `generate_lead`, `web_vitals`, `ai_referral`, and the Package Builder's own events. `view_promotion` and `select_promotion` (home hero) are not sent yet: they arrive with PR #1624. Items carry the product id (the same id as in the Merchant Center feed), name, brand, category and price in BDT.

- **`purchase`** is built from the order the server returned, with `transaction_id` = the order number. It is sent once per order per browser, and GA4 itself drops a repeated `transaction_id`. `value` = the items after any coupon, without delivery (`shipping` is its own field).
- `purchase` is a **key event** in GA4 by default. Check under Admin → Data display → **Events** (a star beside it).

Then, optional: link Search Console (Admin → Product links → Search Console links).

## 2. Meta Pixel and Conversions API

Use the client's own Meta Business portfolio. Meta renames its menus from time to time: if a name differs, look for the closest one.

1. **business.facebook.com → Events Manager → Connect data → Web** → name the dataset (pixel) after the shop. Choose to set it up **manually**: do not install a partner integration, and do not paste Meta's code anywhere.
2. Copy the **Pixel ID** (Events Manager → Data sources → the pixel → Settings; a number of 15 or 16 digits).
3. **Settings of the pixel in Events Manager**, set these so the shop's promise to visitors stays true:
   - **Automatic advanced matching: off.** With it on, the pixel would read emails and phone numbers typed into the shop's forms.
   - **Automatic events (events without code): off**, and do not add events with the Event Setup Tool: the shop sends its own.
4. **Verify the domain:** Business settings → Brand safety → **Domains** → add the bare domain (`<shop domain>`, no `www`, no `https://`) → choose **DNS TXT** → add the record in Cloudflare DNS → Verify.
5. **Conversions API token:** Events Manager → the pixel → **Settings** → section Conversions API → under "Set up manually" press **Generate access token** (needs developer rights on the business). Copy it at once, straight into the admin (step 6); do not keep it in a note or a chat.
6. Shop admin → Integrations → **Meta Pixel and Conversions API**: paste the **Pixel ID** and the **access token** → Save.
   - Pixel ID only = browser events only. Add the token later if you want.
   - The token is stored encrypted and is never shown again or sent to the storefront.
   - Server events also need the backend's `STOREFRONT_URL` to be the shop's public address (it is on a deployed shop): the page address sent to Meta is built from it, and without it nothing is sent.
7. **Test before real traffic counts:** Events Manager → the pixel → **Test events** → copy the code under "Confirm your server's events are set up correctly" (`TEST12345`) → paste it into **Test event code** in the admin → Save. Then, in a normal browser window on the live shop: Accept the banner, open a product, add it to the cart, place a test order.
   - Test events shows `PageView`, `ViewContent`, `AddToCart`, `Purchase`.
   - `AddToCart` and `Purchase` appear from **Browser and Server**, marked **Deduplicated**.
   - `Purchase` shows value and currency BDT, and "Email, Phone" under the server event's parameters as hashed.
8. **Empty the Test event code field and save.** While a code is saved, Meta treats the server events as tests.
9. Cancel the test order in the admin.
10. Before the shop takes online payments: one paid sandbox order through each gateway. The gateway sends the shopper back with its own parameters in the address (`?status=…&tran_id=…`): check that the address loses them and that one `Purchase` follows on the order page.

To switch Meta off, remove the pixel ID: the banner goes back to its earlier text and nothing of Meta loads.

### What the shop sends to Meta

| Event | When | Browser | Server |
|---|---|---|---|
| `PageView` | every page the pixel runs on (below) | yes | no |
| `ViewContent` | product page | yes | no |
| `AddToCart` | add to cart | yes | yes |
| `Lead` | contact form, notify me, product request, price alert, site survey | yes | yes |
| `CompleteRegistration` | account created | yes | no |
| `Purchase` | order confirmed, once per order | yes | yes, with hashed email and mobile |

**Not sent, on purpose:** Meta gets the page's address with every event, so the pixel does not run on search, account, checkout, order tracking or shared package pages, nor on an address with a parameter the shop does not know as harmless (the package builder with a saved package, `?p=`, for example). So there is no `Search`, `InitiateCheckout` or `AddPaymentInfo`, and a `Lead` or `CompleteRegistration` made on such a page is not sent either. A purchase on `/order-confirmed?payment=late` is not sent.

**Naming campaigns:** use plain Latin letters, digits, spaces, `-`, `_`, `.`, `,`, `|` and `+` in campaign, ad set and ad names, up to 60 characters. The names travel in the landing address (`utm_campaign=…`), and Meta gets that address. A name in Bangla, with another sign, or with a number that looks like a mobile number (10 digits starting with 13 to 19 are enough) switches the pixel off for that landing page.

Product ids are the same as in the Meta catalogue feed (`/feeds/meta.csv`), so the pixel can be connected to the catalogue (Commerce Manager → Catalogue → Events).

## 3. Google Merchant Center

There is no ID to enter in the shop. Each shop publishes its own feed:

- Google: `https://<shop domain>/feeds/google.xml`
- Meta catalogue: `https://<shop domain>/feeds/meta.csv`
- What is in it and what is left out, right now: `https://<shop domain>/feeds/status`

Steps (account, business details, shipping, returns, adding the feed as a daily scheduled fetch, free listings): [product-feeds.md](product-feeds.md). In short: create the account with the client's Google account, verify and claim the website (one click when Search Console is verified on the same account), add the feed by link with country **Bangladesh**, language **English**, fetch **daily**.

Left out of the feed on purpose: products without a photo, "noindex" products, call-for-price products, products with several variants, cable sold by the metre, and any product staff switched off for Merchant Center on its SEO card. Price and stock in the feed are read the same way as on the product page, so they cannot differ.

**Hold the submission until the stock count is loaded** (HANDOFF): before that the availability in the feed is wrong. A shop with stock tracking off shows every product in stock; one with it on shows every product out of stock. Do not submit the feed before the count.

## 4. After go-live

- Day 1: GA4 Realtime shows page views and, after a test order, `purchase`. Meta Events Manager → Overview shows events from Browser and Server with no errors under Diagnostics.
- Day 3: GA4 → Reports → Monetisation → Ecommerce purchases shows items; the custom dimensions have data.
- Week 1: Merchant Center → Products → Needs attention; write the count of valid products on issue #507.
- If Meta starts refusing the server events with a version error: the Graph API version is one constant, `META_GRAPH_VERSION` in `apps/backend/src/lib/meta-capi.ts` (the backend log line starts with `meta-capi:`).

## Official documents this was written from (24 Dec 2026)

- GA4 ecommerce events: https://developers.google.com/analytics/devguides/collection/ga4/ecommerce
- GA4 recommended events reference: https://developers.google.com/analytics/devguides/collection/ga4/reference/events
- Consent Mode: https://developers.google.com/tag-platform/security/guides/consent
- GA4 Measurement ID: https://support.google.com/analytics/answer/12270356
- GA4 custom dimensions: https://support.google.com/analytics/answer/14240153
- GA4 key events: https://support.google.com/analytics/answer/13128484
- Meta Pixel: https://developers.facebook.com/docs/meta-pixel/get-started and https://developers.facebook.com/docs/meta-pixel/reference
- Meta Pixel and consent: https://developers.facebook.com/docs/meta-pixel/implementation/gdpr
- Conversions API, getting a token: https://developers.facebook.com/docs/marketing-api/conversions-api/get-started
- Conversions API request and parameters: https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api and https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
- De-duplication: https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
- Domain verification: https://developers.facebook.com/docs/sharing/domain-verification/verifying-your-domain
- Merchant Center product data specification: https://support.google.com/merchants/answer/7052112
- Merchant Center, products from a file and scheduled fetch: https://support.google.com/merchants/answer/12158380 and https://support.google.com/merchants/answer/1219255
