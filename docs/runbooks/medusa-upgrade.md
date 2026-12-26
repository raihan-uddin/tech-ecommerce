# Medusa 2.25.5 upgrade

Source: the upgrade PR (replaces #1727), `infra/scripts/deploy.sh`. The upgrade goes out as a release of its own.

## Before the release
1. Upstream issues still open on 27 Dec 2026 that touch us: [medusajs/medusa#18439](https://github.com/medusajs/medusa/issues/18439) (below), [#18435](https://github.com/medusajs/medusa/issues/18435) (two guest carts at once with the same new email), [#18576](https://github.com/medusajs/medusa/issues/18576) (an order edit or exchange drops the order's promotion once its campaign budget is used up; also on 2.23.1), [#18592](https://github.com/medusajs/medusa/issues/18592) (cancelling a paid order with an open order edit refunds first; our cancel refuses orders that hold captured money, so it does not reach that step), [#17285](https://github.com/medusajs/medusa/issues/17285) (log out; our dashboard patch). [#18347](https://github.com/medusajs/medusa/issues/18347) needs no action: `JWT_SECRET` and `COOKIE_SECRET` are required in production. A newer patch version may have fixed them.
2. See what the shop would leave out, days before the release (read only, helper `dc`: [README.md](README.md)):
   ```sh
   KEY=$(grep ^MEDUSA_PUBLISHABLE_KEY= /srv/$P/.env | cut -d= -f2)
   dc exec -T postgres psql -U postgres -d medusa -At -v key="$KEY" -f - < ~/tech-ecommerce/infra/postgres/shop-visibility.sql
   ```
   Nothing printed = nothing disappears.

## Products and categories the shop leaves out
Until Medusa 2.25 a shop with one sales channel also showed products that were in no sales channel. Now they are gone from the shop, from search and from the feeds.

- `product|<handle>`: published, but in no sales channel of the shop's publishable key. **`deploy.sh` stops** and names them. In admin open the product → Sales channels → add the shop's channel, or set the product to draft. Then deploy again. Going on without fixing them: `ALLOW_HIDDEN_PRODUCTS=yes` in the env file, logged on every deploy; remove it afterwards.
- `category|<handle>`: a switched-off or internal subcategory of a category the shop shows. Only a warning, because staff switch categories off on purpose. If it should be in the menu, switch it on in admin.
- "could not check": the query did not run, or `MEDUSA_PUBLISHABLE_KEY` is empty in the env file. The deploy goes on; look at a category and a product on the shop afterwards.

## What else changes with 2.25.4 and 2.25.5
- Lists in a query string are limited to 1000 entries (2.25.4, a security fix; until now our own patch).
- Draft orders take automatic promotions, as carts do (2.25.4). With two active automatic promotions that both reduce delivery, Confirm on a staff order is refused until the Owner sets one to Inactive; staff then cancel the edit and start it again.
- Payment notifications: core answers every error as `400 Webhook error`, without the reason. Our middleware checks the provider first, so a failure still answers 500 (the gateway sends it again) and the reason is in the log as `Payment webhook error: …`.
- Reservations: core now refuses a batch whose lines together need more than one location has. Core puts every cart line at the first location, and the shop moves lines to the locations that have them (issue 1775), so `patches/@medusajs__inventory@2.25.5.patch` keeps the check per line, as up to 2.23. Drop the patch only together with a change to how lines are placed.
- Two-step sign-in: switching it on answers with the recovery codes and a new token; a login from before the setup is refused until the staff member signs in with a code. `POST /auth/mfa/recovery-codes` is always refused.
- A cart refresh sets each line's compare-at price from the variant's current original price (2.25.5).
- Deleting a variant deletes its image links; restoring it restores them (2.25.5).
- Admin: a new Events page (`/admin/events/*`, failed and delivered events, retry and discard). Owner only, every write in the activity log.
- No new migration for us: the only new ones are in `event-bus-postgres`, which the shop does not use.

## Rolling back
The database change is two new columns with a default, so the older version runs on the new schema: roll the code back as in [rollback.md](rollback.md), without a restore. Two-step sign-ins that were open at that moment have to be started again.

## Sign-in and Redis
Open two-step sign-ins, wrong-code counts and Google's one-time `state` are now in Redis under `medusa-cache:`, each with an end time of at most 20 minutes. With Redis down, staff sign-in, two-step sign-in and Google sign-in answer "Sign-in is not possible right now" at once. [incident.md](incident.md) has the rest.

## An order's amount due is wrong after a refund
Medusa 2.25 writes a refund in three steps: a credit line on the order (it lowers what the order is worth), the refund at the payment provider, the money movement. If the server stops between the last two, the next refund adds the missing money movement but not the credit line (18439). The money is right; the order's **outstanding amount** is not.

**How staff notice:** the order was refunded, and the order page still shows an outstanding amount, with "Mark as paid", as if the customer had to pay again. **Do not press "Mark as paid" and do not ask the customer for money.** All such orders:
```sh
dc exec -T postgres psql -U postgres -d medusa <<'SQL'
select o.display_id, o.id, s.totals->>'pending_difference' as outstanding, sum(r.amount) as refunded
  from "order" o
  join order_summary s on s.order_id = o.id and s.version = o.version and s.deleted_at is null
  join order_payment_collection opc on opc.order_id = o.id and opc.deleted_at is null
  join payment p on p.payment_collection_id = opc.payment_collection_id and p.deleted_at is null
  join refund r on r.payment_id = p.id and r.deleted_at is null
 where o.canceled_at is null and (s.totals->>'pending_difference')::numeric > 0
 group by 1, 2, 3 order by 1;
SQL
```
An order can also be in this list because an item was added after the refund; compare the refunds on the order page with the outstanding amount first.

**Repair** (needs the `refunds.create` permission, normally the Owner; it moves no money and is written to the activity log): add the missing credit line for exactly the outstanding amount. Medusa has no button for it, so send the request from the browser console of the signed-in admin:
```js
await fetch("/admin/orders/<order id>/credit-lines", {
  method: "POST",
  credentials: "include",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ amount: <outstanding>, reference: "refund repair", reference_id: "<refund id>" }),
}).then((r) => r.status);
```
It answers 200 and the outstanding amount is 0. Medusa refuses more than the outstanding amount.
