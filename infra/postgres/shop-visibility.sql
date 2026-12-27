-- What the shop's Store API leaves out since Medusa 2.25 (read only). deploy.sh runs it before
-- every deploy; by hand: docs/runbooks/medusa-upgrade.md. One line per find: <kind>|<handle>.
-- psql variable `key`: the publishable key the storefront uses (Medusa makes a second, unused key
-- and sales channel of its own, so "any key" would hide a product put in the wrong channel).
--   product:  published, but in no sales channel of that key. Medusa before 2.25 still showed it
--             when the key has a single sales channel; now nobody sees it.
--   category: switched off or internal, under a category the shop shows. Medusa before 2.25
--             still listed it among its parent's subcategories.
select 'product|' || p.handle
  from public.product p
 where p.deleted_at is null and p.status = 'published'
   and not exists (
     select 1
       from public.product_sales_channel ps
       join public.publishable_api_key_sales_channel ks
         on ks.sales_channel_id = ps.sales_channel_id and ks.deleted_at is null
       join public.api_key k
         on k.id = ks.publishable_key_id and k.token = :'key' and k.deleted_at is null
      where ps.product_id = p.id and ps.deleted_at is null)
union all
select 'category|' || c.handle
  from public.product_category c
  join public.product_category parent on parent.id = c.parent_category_id
 where c.deleted_at is null and (not c.is_active or c.is_internal)
   and parent.deleted_at is null and parent.is_active and not parent.is_internal
 order by 1;
