# Medusa 2.25.5 upgrade

Source: the upgrade PR (replaces #1727), `infra/scripts/deploy.sh`. The upgrade goes out as a release of its own.

## Before the release
1. Upstream issues still open on 27 Dec 2026 that touch us: [medusajs/medusa#18435](https://github.com/medusajs/medusa/issues/18435) (two guest carts at once with the same new email), [#18576](https://github.com/medusajs/medusa/issues/18576) (an order edit or exchange drops the order's promotion once its campaign budget is used up; also on 2.23.1), [#18592](https://github.com/medusajs/medusa/issues/18592) (cancelling a paid order with an open order edit refunds first; our cancel refuses orders that hold captured money, so it does not reach that step), [#17285](https://github.com/medusajs/medusa/issues/17285) (log out; our dashboard patch). [#18347](https://github.com/medusajs/medusa/issues/18347) needs no action: `JWT_SECRET` and `COOKIE_SECRET` are required in production. [#18439](https://github.com/medusajs/medusa/issues/18439) (a refund that stops halfway) does not reach us: our own refund route writes the order's side in one transaction and finishes a stopped refund on the next try. Orders from before that route: [half-cancelled-orders.md](half-cancelled-orders.md), section 1. A newer patch version may have fixed them.
2. See what the shop would leave out, days before the release (read only, helper `dc`: [README.md](README.md)):
   ```sh
   KEY=$(grep ^MEDUSA_PUBLISHABLE_KEY= /srv/$P/.env | cut -d= -f2)
   dc exec -T postgres psql -U postgres -d medusa -At -v key="$KEY" -f - < ~/tech-ecommerce/infra/postgres/shop-visibility.sql
   ```
   Nothing printed = nothing disappears.
3. Do not deploy around 02:00: the nightly backup reads the same tables, and the migrations and the shop would wait for it.

## Products and categories the shop leaves out
Until Medusa 2.25 a shop with one sales channel also showed products that were in no sales channel. Now they are gone from the shop, from search and from the feeds.

- `product|<handle>`: published, but in no sales channel of the shop's publishable key. **`deploy.sh` stops** and names them. In admin open the product → Sales channels → add the shop's channel, or set the product to draft. Then deploy again. Going on without fixing them: `ALLOW_HIDDEN_PRODUCTS=yes` in the env file, logged on every deploy; remove it afterwards.
- `category|<handle>`: a switched-off or internal subcategory of a category the shop shows. Only a warning, because staff switch categories off on purpose. If it should be in the menu, switch it on in admin.
- "could not check": the query did not run, or `MEDUSA_PUBLISHABLE_KEY` is empty in the env file. The deploy goes on; look at a category and a product on the shop afterwards.

## What else changes with 2.25.4 and 2.25.5
- Lists in a query string are limited to 1000 entries (2.25.4, a security fix; until now our own patch).
- Draft orders take automatic promotions, as carts do (2.25.4). They are worked out again at every change of the items, and they also reduce a price that staff agreed by hand and a typed item such as "Installation". Confirm compares what the customer then pays for a typed price with the minimum margin (`src/lib/order-price-guard.ts`, tests `order-price-margin.spec.ts`), not for a typed item: look at the total before confirming a staff order. With two active automatic promotions that both reduce delivery, Confirm on a staff order is refused until the Owner sets one to Inactive; staff then cancel the edit and start it again.
- Payment notifications: core answers every error as `400 Webhook error`, without the reason. Our middleware checks the provider first, so a failure still answers 500 (the gateway sends it again) and the reason is in the log as `Payment webhook error: …`.
- Reservations: core now refuses a batch whose lines together need more than one location has. Core puts every cart line at the first location, and the shop moves lines to the locations that have them (issue 1775), so `patches/@medusajs__inventory@2.25.5.patch` keeps the check per line, as up to 2.23. Drop the patch only together with a change to how lines are placed.
- Admin widget order: 2.25's layout puts every `.before` widget (the Price box and others) at the bottom of its section. `patches/@medusajs__dashboard@2.25.5.patch` adds `placeWidgetEntry` and keeps each widget's `placement` in `getWidgetsForSections` (issue 2331); `dashboard-patch.unit.spec.ts` fails if a part is missing. Drop this hunk when upstream Medusa honours `.before` zones again.
- Photos on Medusa's product pages (issue 2482): Medusa sends the whole photo list, without saying which one the person saw. The patch lets the three places that do so (the photos on the product page, the gallery and the "Edit media" form) say it, and `useUpdateProduct` then sends `expected_updated_at`; the server refuses when the photos changed meanwhile. The three places also wait until the save before has ended and the product is read again (`useProductSaving`), so one fast person is not refused. The photos on the product page belong to one product (`key`), and only the deleted ones lose their tick. `dashboard-patch.unit.spec.ts` fails if a part is missing or a fourth place sends photos. Drop it when Medusa checks this itself, or sends only what was added and removed.
- Price lists: `patches/@medusajs__pricing@2.25.5.patch` keeps a price's own row and its rules when it is saved again, and `patches/@medusajs__core-flows@2.25.5.patch` saves changed, removed and added prices one after another. Check on the next upgrade with `integration-tests/http/ruled-prices.spec.ts` and `price-margin.spec.ts`. The pricing, promotion, user, customer, product, sales-channel and api-key patches pass the running transaction on, so one save uses one database connection. Check with `one-connection.spec.ts`.
- Two-step sign-in: switching it on answers with the recovery codes and a new token; a login from before the setup is refused until the staff member signs in with a code. `POST /auth/mfa/recovery-codes` is always refused.
- A cart refresh sets each line's compare-at price from the variant's current original price (2.25.5).
- Deleting a variant deletes its image links; restoring it restores them (2.25.5).
- Admin: a new Events page (`/admin/events/*`, failed and delivered events, retry and discard). Owner only, every write in the activity log.
- Database, 2.23.1 to 2.25.5: two new columns (`product_product_option.rank`, `promotion_application_method.line_item_min_quantity`). The other new migrations belong to `event-bus-postgres` and `workflows`, which the shop does not use. Leave the feature flag `workflow_engine_v2` off: it would create six more tables.

## Rolling back
The database change is two new columns with a default, so the older version runs on the new schema: roll the code back as in [rollback.md](rollback.md), without a restore. Two-step sign-ins that were open at that moment have to be started again.

## Sign-in and Redis
Open two-step sign-ins, wrong-code counts and Google's one-time `state` are now in Redis under `medusa-cache:`, each with an end time of at most 20 minutes. With Redis down, staff sign-in, two-step sign-in and Google sign-in answer "Sign-in is not possible right now" at once. [incident.md](incident.md) has the rest.
