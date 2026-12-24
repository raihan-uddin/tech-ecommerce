# Arvex info and policy pages (EN + বাংলা)

**Status:** APPROVED by the owner on 13 Dec 2026 as written (all ten pages, EN + বাংলা; indexable). Arvex may still rewrite any page later; earlier: placeholder seed, owner decision 12 Dec 2026 · **Issues:** #818, #117

The same ten pages, slugs and structure as the other client (`about`, `contact`, `delivery`, `how-to-buy`, `warranty`, `privacy`, `terms`, `track-order`, `help`, `faq`), each in English and বাংলা. The format rules (placeholders, `## In short`, `Last updated:`, the FAQ headings) are in [`clients/tmebd/content/README.md`](../../tmebd/content/README.md).

## How to find and replace the placeholders

Every file here has `status: placeholder` in its front matter:

```bash
grep -l "^status: placeholder" clients/arvex/content/*.md
```

- A page that is not `status: approved` is shown to customers and linked from the footer, but it is `noindex` and stays out of the sitemap. So nothing here is indexed until Arvex has approved it.
- When Arvex has checked or rewritten a page, set **both** language files to `status: approved` and rebuild the storefront. The page is then indexable and listed in `/sitemaps/pages.xml` and `/sitemaps/bn.xml`.

## What the pages say

The wording is Arvex's own: no sentence is copied from another client's pages. The policy substance is the template's standard one:

- **Payment:** cash only. Cash on delivery, or cash at the showroom when the customer collects. No online payment is mentioned.
- **Delivery:** the charges come from admin settings (`{{delivery.insideDhaka}}`, `{{delivery.outsideDhaka}}`); showroom pickup is free. No delivery time is promised.
- **Returns (owner, 18 Dec 2026, like Star Tech):** an online order that arrives with a manufacturing fault is replaced if reported within 24 hours of delivery (box intact, an unbroken unboxing video from receiving the parcel to opening it, checked at the showroom); no change-of-mind returns; a refund only when a faulty product cannot be replaced, within 3–10 working days. Return period in admin Support: 1 day.
- **Warranty:** the manufacturer's warranty, claimed through the showroom with the invoice.
- **Installation:** offered on request (About us); no booking flow is described.
- **Privacy:** names the courier, Brevo (email), Google Analytics (only after consent), YouTube (only when a product video is played) and the error-monitoring service. Meta (Facebook, Instagram) is named as "only if we use Meta's advertising tools, and only after Accept" (issue 558): the page is static, so the wording holds whether the Meta connector is on or off.
- Name, address, phone, email, opening hours and legal ids are `{{placeholders}}` filled from admin settings, which are first seeded from `clients/arvex/client.json`. A line whose setting is empty is left out, so the legal ids appear by themselves once they are entered.

## Not in the pages, on purpose

No founding year, company history, awards, brand authorisations, legal numbers, delivery times or data-retention period. Add them only when Arvex gives them.

## To confirm with Arvex

1. The company story for About us.
2. Whether the showroom takes anything other than cash.
3. Delivery times, and who pays the courier when an order is refused.
4. How long customer data is kept.
5. A native-speaker check of the Bangla wording.
