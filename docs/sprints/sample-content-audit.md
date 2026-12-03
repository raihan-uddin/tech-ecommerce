# Sample-content audit before launch (#272)

The Figma designs carry illustrations that must not reach customers as if they were real
(package-builder-spec §8, Figma notes 238:10213 and 238:10216). This is the checklist, filled in
from the code on `main` on 4 Dec 2026. **Owner sign-off is still needed** (last section).

## What the storefront shows at launch

| Sample in the design | At launch | How it is kept out | Checked by |
|---|---|---|---|
| Ratings and review counts | Not shown | No rating or review component exists. Product JSON-LD carries no `aggregateRating` (no verified reviews yet). | `lib/catalog/product-detail.ts` (comment and code); structured-data tests |
| Google rating (greyed stars) | Not shown | No component; will come with the Google profile connection (post-launch). | grep of `apps/storefront/src` for rating/review/google: only SEO and consent code |
| Price-history chart | Not shown | No component. | same |
| Quotation and request numbers | Not shown | Product requests (Demand) answer `{ ok: true }` only; no number is shown to the customer. | `integration-tests/http/demand.spec.ts` |
| "People waiting" and Demand counts | Not shown | Customers see the stock state only. Counts exist in the admin Demand board, from real rows. | `Demand.tsx`; `demand.spec.ts` (admin summary) |
| Brand and payment marks | Footer shows COD and pay-at-showroom only; checkout lists the methods enabled in admin | No bKash, card or bank marks until those gateways are live. Payment methods come from admin settings, not from the design. Brand marks are the client's own logos (`clients/<id>/`). | `payment-methods.spec.ts`; `e2e/tests/checkout.spec.ts` |
| EMI text (add-on) | Not shown | No EMI component or string. | grep of `messages/en.json`: no EMI key |
| Installation prices (examples) | Not shown | Only a wording ("Installation available, we'll call you"), and only for clients with `features.installation`. | `ProductPage.tsx`, `Footer.tsx`; `messages/en.json` |
| Opening prices and catalogue | Real | One-time ERP import, then admin. | import runbook |

Anything added later (reviews, Google rating, EMI, price chart) must come with real data or stay
hidden, and this table must be updated in the same PR.

## Accessibility (axe)

`e2e/tests/a11y.spec.ts` runs axe (WCAG 2 A and AA plus best practice) on home, category listing,
the empty listing, product, search, sign in, register, reset password, contact, cart drawer, cart
and checkout, in English and `/bn`, desktop (1440) and mobile (390). The test fails on any
violation, not only critical ones, so "zero critical axe violations" holds whenever the `e2e` CI
job is green.

Keyboard and screen-reader checks by hand are not part of this file; do them on the staging site
before 10 Dec.

## Sign-off

- [ ] Owner has read the table above and agrees every row is hidden or real.
- Date and name:
