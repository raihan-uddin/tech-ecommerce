# Runbook: products that cannot be ordered (no shipping profile)

**Use it when:** checkout answers "We could not place your order" for one product or for every cart it is in, and once per shop after the release that fixes issue 1866.

A product needs the shipping profile that the shop's delivery options use. Without it, an order with that product is refused when its stock is tracked, together with everything else in the cart. When its stock is not tracked it can be ordered, but not packed in one parcel with other products. The imports set the profile; since issue 1866 every new product gets it (admin form, batch, CSV import), and one chosen on purpose stays. Since issue 1876 taking the profile away on a product's page sets the shop's one again, and a profile that no delivery option uses is refused; the last delivery option of a profile that products use cannot be deleted or changed to another profile.

Set `P`, `V` and `dc()` as in [README.md](README.md).

## 1. How many are there (read-only)

```sh
dc exec -e PGOPTIONS="-c default_transaction_read_only=on" postgres psql -U postgres -d medusa
```

```sql
select count(*) as products, string_agg(p.handle, ', ' order by p.handle) as handles from public.product p where p.deleted_at is null and p.status = 'published' and not exists (select 1 from public.product_shipping_profile l join public.shipping_profile s on s.id = l.shipping_profile_id and s.deleted_at is null where l.product_id = p.id and l.deleted_at is null and exists (select 1 from public.shipping_option o where o.shipping_profile_id = s.id and o.deleted_at is null and not exists (select 1 from public.shipping_option_rule r where r.shipping_option_id = o.id and r.deleted_at is null and r.attribute = 'is_return' and r.value #>> '{}' = 'true')));
```

The list has products without a profile and products whose profile no delivery option uses.

## 2. Repair

First a dry run: it lists the handles, drafts too, and writes nothing. Then the same with `apply`. It adds only the missing link and changes no order; a second run finds nothing. A product whose profile no delivery option uses is listed with the name of that profile and not changed: on the product's page → Shipping configuration, choose another one, or take it away to get the shop's one back.

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/shipping-profile-repair.js
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/shipping-profile-repair.js apply
```

Carts that are already open work again: the customer presses "Place order" once more. The query of step 1 must now answer 0.

**"The shop's shipping options use more than one shipping profile":** nothing was written, because no one can tell which profile a product needs. Set it by hand: the product's page → Shipping configuration. Until then, a new product without a chosen profile is refused with the same message.

Before the fix is installed, staff can do the same by hand: choose the shipping profile in the product form, or later on the product's page.
