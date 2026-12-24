# Runbook: products that cannot be ordered (no shipping profile)

**Use it when:** checkout answers "We could not place your order" for one product or for every cart it is in, and once per shop after the release that fixes issue 1866.

A product needs the shipping profile that the shop's delivery options use. Without it, an order with that product is refused when its stock is tracked, together with everything else in the cart. When its stock is not tracked it can be ordered, but not packed in one parcel with other products. The imports set the profile; since issue 1866 every new product gets it (admin form, batch, CSV import), and one chosen on purpose stays. Since issue 1876 taking the profile away on a product's page sets the shop's one again, and another profile than checkout needs is refused. Checkout needs the one of the two delivery options (inside and outside Dhaka); in a shop with pickup only, the one of the pickup options. A change to the shipping options that would stop orders is refused too.

Set `P`, `V` and `dc()` as in [README.md](README.md).

## 1. How many are there (read-only)

```sh
dc exec -e PGOPTIONS="-c default_transaction_read_only=on" postgres psql -U postgres -d medusa
```

```sql
with offered as (select o.shipping_profile_id as profile, f.type = 'pickup' as pickup from public.shipping_option o join public.shipping_option_type t on t.id = o.shipping_option_type_id join public.service_zone z on z.id = o.service_zone_id join public.fulfillment_set f on f.id = z.fulfillment_set_id where o.deleted_at is null and (f.type = 'pickup' or t.code in ('delivery-dhaka', 'delivery-outside-dhaka')) and not exists (select 1 from public.shipping_option_rule r where r.shipping_option_id = o.id and r.deleted_at is null and ((r.attribute = 'enabled_in_store' and r.value #>> '{}' = 'false') or (r.attribute = 'is_return' and r.value #>> '{}' = 'true')))), needed as (select profile from offered where not pickup or (select bool_and(pickup) from offered)) select count(*) as products, string_agg(p.handle, ', ' order by p.handle) as handles from public.product p where p.deleted_at is null and p.status = 'published' and not exists (select 1 from public.product_shipping_profile l where l.product_id = p.id and l.deleted_at is null and l.shipping_profile_id in (select profile from needed) and not exists (select 1 from needed n where n.profile <> l.shipping_profile_id));
```

The list has products without a profile and products with another one than checkout needs.

## 2. Repair

First a dry run: it lists the handles, drafts too, and writes nothing. Then the same with `apply`. It adds only the missing link and changes no order; a second run finds nothing. A product with another profile is listed with its name and not changed: on the product's page → Shipping configuration, choose the right one, or take it away to get the shop's one back. A pickup option with another profile than the delivery options is named here and in the log at start: orders with it are refused until it has the same one (Settings → Locations & Shipping → Edit option).

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/shipping-profile-repair.js
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/shipping-profile-repair.js apply
```

Carts that are already open work again: the customer presses "Place order" once more. The query of step 1 must now answer 0.

**"the shop's delivery options have different shipping profiles":** nothing was written, because no product fits both. Give them the profile that the products have: Settings → Locations & Shipping → the location → Edit option, one after the other. Until then, new products are refused with the same message.

Before the fix is installed, staff can do the same by hand: choose the shipping profile in the product form, or later on the product's page.
