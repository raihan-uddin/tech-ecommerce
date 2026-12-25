# TMEBD launch pages (EN + বাংলা)

**Status:** APPROVED launch content (owner decision, 4 Dec 2026: "make pages with content, I will change it later") · **Issues:** #626, #777 · **Drafted:** 3 Dec 2026 by the localization specialist

These are the info and policy pages for the 10 Dec 2026 launch. The owner can change any of them later: edit the file and rebuild the storefront.

**How they are used (#757, lead decision 3 Dec 2026):** at launch the storefront renders these files directly at their URLs (EN and `/bn`); Payload (#574) takes over after launch. Files are named `<slug>.<locale>.md`, so they also load into Payload unchanged. The slugs are fixed (product-owner decision, 3 Dec 2026) and the footer links to them.

- A client folder without a file for a page has no such page: its footer / checkout link is hidden and the URL is 404. A missing `.bn.md` sends `/bn/<slug>` to the English page (301).
- `status: approved` pages are indexable and listed in `/sitemaps/pages.xml`. A page with any other status is `noindex` and stays out of the sitemap: `status: draft` for a new page until its text is approved, `status: placeholder` for standard text seeded for a client who has yet to supply their own (issue 818).
- The files are read at build time: a text change needs a new storefront build.
- A line whose placeholder has no value in admin settings yet is left out of the page.
- `return_form_note` in the front matter of `warranty.<locale>.md` (optional) is one condition of that page, shown above the button of the return request form (issue 230). Keep it true to the page: change or remove it in both languages when the condition changes. Plain text, no placeholders.

| Page                                                    | English                                | বাংলা                                  | Slug           |
| ------------------------------------------------------- | -------------------------------------- | -------------------------------------- | -------------- |
| About us                                                | [about.en.md](about.en.md)             | [about.bn.md](about.bn.md)             | `/about`       |
| Contact                                                 | [contact.en.md](contact.en.md)         | [contact.bn.md](contact.bn.md)         | `/contact`     |
| Delivery and store pickup                               | [delivery.en.md](delivery.en.md)       | [delivery.bn.md](delivery.bn.md)       | `/delivery`    |
| How to buy (ordering + payment: COD, pay at showroom)   | [how-to-buy.en.md](how-to-buy.en.md)   | [how-to-buy.bn.md](how-to-buy.bn.md)   | `/how-to-buy`  |
| Returns and warranty                                    | [warranty.en.md](warranty.en.md)       | [warranty.bn.md](warranty.bn.md)       | `/warranty`    |
| Privacy policy                                          | [privacy.en.md](privacy.en.md)         | [privacy.bn.md](privacy.bn.md)         | `/privacy`     |
| Terms and conditions                                    | [terms.en.md](terms.en.md)             | [terms.bn.md](terms.bn.md)             | `/terms`       |
| Order tracking help (text shown with the tracking form) | [track-order.en.md](track-order.en.md) | [track-order.bn.md](track-order.bn.md) | `/track-order` |
| Help Center (links to the pages above, contact details) | [help.en.md](help.en.md)               | [help.bn.md](help.bn.md)               | `/help`        |
| FAQ (accordion + FAQPage JSON-LD)                       | [faq.en.md](faq.en.md)                 | [faq.bn.md](faq.bn.md)                 | `/faq`         |

Bangla pages use the same English slug under `/bn` (`/bn/delivery`), per `docs/l10n/glossary.md` §7.

## What the pages say (launch policies)

- **Payment:** cash on delivery, or pay at the showroom on pickup (cash; other methods on request). We call to confirm every order. The FAQ and How to buy name no fixed count of methods: they say the methods you can use are shown at checkout, so switching an online gateway on or off in admin never leaves them wrong.
- **Delivery:** the charges come from admin settings (launch values ৳60 inside Dhaka, ৳120 outside); store pickup is free. No delivery time is promised: staff say it on the confirmation call.
- **Returns (owner, 18 Dec 2026, issue 1560):** an online order that arrives with a manufacturing fault is replaced if reported within 24 hours of delivery, with an unboxing video from receiving the parcel to opening it; no change-of-mind returns; a refund only when a faulty product cannot be replaced. The warranty page's `Refunds` section carries the `{#refund}` anchor that the checkout's Refund link uses.
- **Warranty:** the manufacturer's warranty, claimed through the showroom with the invoice.
- **VAT:** not charged; nothing is added to the prices shown.
- **Privacy:** data is kept in the shop's own installation; emails go through Brevo; Google Analytics only after consent, changeable with the footer's "Cookie settings" link. Meta (Facebook, Instagram) is named as "only if we use Meta's advertising tools, and only after Accept" (issue 558): the page is static, so the wording holds whether the Meta connector is on or off.
- **Order status** on `/track-order` uses the names the account pages show: Processing, Ready for pickup, Shipped, Delivered, Cancelled.
- No legal number is typed into a page, and no delivery time, return window or retention period is promised: add them only when the client gives them. Exception: the owner's 18 Dec 2026 return rules (report within 24 hours of delivery, refund within 3 to 10 working days) are in the Returns and warranty, Terms and FAQ pages.

## Rules for the page text

- Business details are **placeholders** filled from admin settings (#367), never typed into page text:

| Placeholder                                                                  | Setting                                                        |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `{{business.tradingName}}`                                                   | trading name                                                   |
| `{{business.legalName}}`                                                     | legal name                                                     |
| `{{contact.hotline}}`                                                        | hotline                                                        |
| `{{contact.phones}}`                                                         | extra phones with labels                                       |
| `{{contact.email}}`                                                          | email (info)                                                   |
| `{{address.full}}`                                                           | full showroom address                                          |
| `{{address.mapUrl}}`                                                         | Google Maps link                                               |
| `{{hours}}`                                                                  | opening hours table (per day, incl. Friday)                    |
| `{{legal.tradeLicence}}`, `{{legal.tin}}`, `{{legal.bin}}`, `{{legal.dbid}}` | legal IDs                                                      |
| `{{delivery.insideDhaka}}`, `{{delivery.outsideDhaka}}`                      | delivery charges (launch values ৳60 / ৳120, editable in admin) |
| `{{site.url}}`                                                               | site address                                                   |

- Prices and numbers use Latin digits in both languages (`৳60`).
- None of the pages names an online gateway or a fixed number of payment methods, and none mentions EMI, installation booking or "expected" stock (#626 acceptance criteria).

## Still open with TMEBD (the pages are worded so that none of these blocks launch)

1. Delivery times inside and outside Dhaka.
2. Who pays the courier charge when an order is refused or returned.
3. Showroom payment methods other than cash.
4. How long customer data is kept.
5. Company history and facts for About us (founding year, brands they are authorised for).
6. A native-speaker check of the Bangla wording.

Not drafted here: a separate Store pickup page. Pickup is covered on the Delivery page and payment on How to buy.

## Policy summary (`privacy`, `terms`, `delivery`, `warranty`, `how-to-buy`)

A section titled exactly `## In short` (English) or `## সংক্ষেপে` (Bangla), with `-` bullets, is shown in the blue summary box under the title. Summary bullets are plain text only. A line `Last updated: …` or `সর্বশেষ আপডেট: …` is shown as the caption under the title. Both are removed from the article body. Other pages do not use them.

## FAQ format (`faq.<locale>.md`, issues 527 and 249)

The `faq` page is shown as an accordion, and its questions go into FAQPage structured data (Google shows every question and answer on the page, so write nothing in the Markdown that you would not want visible).

- `# Title` and any text before the first `##` is the intro.
- `## Topic` starts a group of questions.
- `### Question` is one question: **plain text**, no bold, links or placeholders. Everything up to the next heading is the answer (paragraphs, lists, bold and links are fine; **no tables**).
- Keep the same questions in the same order in the English and Bangla files (a test checks the count).
- A line with an empty setting placeholder is left out. A question left with no answer is hidden, so put a charge on its own line (as the delivery-cost answer does) and the rest of the answer stays.
- Charges and contact details are placeholders, never typed in. The answers must say what the policy pages above say: change both together.

The `help` page is ordinary Markdown (links and contact placeholders).

## Contact form

`/contact` shows the page text and, below it, a message form (name, mobile number or email, optional topic, optional order number, message, one optional file up to 5 MB). It posts to the backend `POST /store/contact`, which stores a ticket and then emails the "new order" alert recipients (Admin → Settings). The visitor is shown the ticket number (`C-2026-00123`) even when that email cannot be sent. The file stays in the private bucket; only staff can download it. A filled honeypot is not stored. There is no public page to look a ticket up. Set the email connector and a recipient before launch so staff also get the mailbox copy. The ticket itself is kept until an erase matched by that email or phone (see `docs/privacy-data-map.md`).
