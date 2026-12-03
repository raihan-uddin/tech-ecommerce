# TMEBD launch pages: drafts (EN + বাংলা)

**Status:** DRAFT for TMEBD review · **Issue:** #626 · **Written:** 3 Dec 2026 by the localization specialist

These are drafts of the info and policy pages for the 10 Dec 2026 launch. They go into Payload (Pages collection, #530) once TMEBD approves them. **Unapproved pages block go-live** (#626).

| Page | English | বাংলা | Slug |
|---|---|---|---|
| About us | [en/about.md](en/about.md) | [bn/about.md](bn/about.md) | `/about` |
| Contact | [en/contact.md](en/contact.md) | [bn/contact.md](bn/contact.md) | `/contact` |
| Delivery and store pickup | [en/delivery.md](en/delivery.md) | [bn/delivery.md](bn/delivery.md) | `/delivery` |
| Payment | [en/payment.md](en/payment.md) | [bn/payment.md](bn/payment.md) | `/payment` |
| Returns and warranty | [en/returns-warranty.md](en/returns-warranty.md) | [bn/returns-warranty.md](bn/returns-warranty.md) | `/returns-warranty` |
| Privacy policy | [en/privacy.md](en/privacy.md) | [bn/privacy.md](bn/privacy.md) | `/privacy` |
| Terms and conditions | [en/terms.md](en/terms.md) | [bn/terms.md](bn/terms.md) | `/terms` |
| Order tracking help | [en/order-tracking.md](en/order-tracking.md) | [bn/order-tracking.md](bn/order-tracking.md) | `/order-tracking-help` |

Bangla pages use the same English slug under `/bn` (`/bn/delivery`), per `docs/l10n/glossary.md` §7.

## Rules for these drafts

- **[TMEBD to confirm]** marks every legal or policy statement, promise or number. TMEBD must confirm or replace each one. We have not invented legal commitments; where TMEBD's text is missing, the draft states only what the launch decisions already say (HANDOFF §2).
- Business details are **placeholders** filled from admin settings (#367), never typed into page text:

| Placeholder | Setting |
|---|---|
| `{{business.tradingName}}` | trading name |
| `{{business.legalName}}` | legal name |
| `{{contact.hotline}}` | hotline |
| `{{contact.phones}}` | extra phones with labels |
| `{{contact.email}}` | email (info) |
| `{{address.full}}` | full showroom address |
| `{{address.mapUrl}}` | Google Maps link |
| `{{hours}}` | opening hours table (per day, incl. Friday) |
| `{{legal.tradeLicence}}`, `{{legal.tin}}`, `{{legal.bin}}`, `{{legal.dbid}}` | legal IDs |
| `{{delivery.insideDhaka}}`, `{{delivery.outsideDhaka}}` | delivery charges (launch values ৳60 / ৳120, editable in admin) |
| `{{site.url}}` | site address |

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

Not drafted here (in #626 but not in this brief): FAQ and a separate Store pickup page (pickup is part of the Delivery page). Add them if the lead wants them as separate pages.
