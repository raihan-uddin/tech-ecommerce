# TMEBD launch pages: drafts (EN + বাংলা)

**Status:** DRAFT for TMEBD review · **Issue:** #626 · **Written:** 3 Dec 2026 by the localization specialist

These are drafts of the info and policy pages for the 10 Dec 2026 launch. **Unapproved pages block go-live** (#626).

**How they are used (#757, lead decision 3 Dec 2026):** at launch the storefront renders these files directly at their URLs (EN and `/bn`); Payload (#574) takes over after launch. Files are named `<slug>.<locale>.md`, so they also load into Payload unchanged. The slugs are fixed (product-owner decision, 3 Dec 2026) and the footer links to them.

- A client folder without a file for a page has no such page: its footer / checkout link is hidden and the URL is 404. A missing `.bn.md` sends `/bn/<slug>` to the English page (301).
- `status: draft` pages are `noindex`. Change it to `status: approved` once TMEBD has approved the text (#671), and remove the **[TMEBD to confirm]** notes.
- The files are read at build time: a text change needs a new storefront build.
- A line whose placeholder has no value in admin settings yet is left out of the page.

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

Bangla pages use the same English slug under `/bn` (`/bn/delivery`), per `docs/l10n/glossary.md` §7.

## Rules for these drafts

- **[TMEBD to confirm]** marks every legal or policy statement, promise or number. TMEBD must confirm or replace each one. We have not invented legal commitments; where TMEBD's text is missing, the draft states only what the launch decisions already say (HANDOFF §2).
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
- None of the pages mentions online payment, EMI, installation booking or "expected" stock (#626 acceptance criteria).

## Questions for TMEBD (owner to collect with the policy texts, #91)

1. Delivery times inside and outside Dhaka, and whether same-day delivery is offered.
2. Who pays the courier charge when an order is refused or returned.
3. Return window (how many days), which products can be returned, and the condition required.
4. How money is given back when a return is accepted (cash at showroom, mobile banking, bank transfer) and how long it takes.
5. Warranty: who handles claims (TMEBD or the brand's service centre), what voids it, and whether the invoice or warranty card is required.
6. Showroom payment methods (cash, card, mobile banking).
7. Whether prices include VAT.
8. How long customer data is kept, and an email or phone for privacy requests.
9. Cancellation rules after an order is confirmed or handed to the courier.
10. Company history and facts for About us (founding year, services, brands they are authorised for).

Not drafted here (in #626 but not in the fixed slug list): FAQ and a separate Store pickup page. Pickup is covered on the Delivery page and payment on How to buy.
