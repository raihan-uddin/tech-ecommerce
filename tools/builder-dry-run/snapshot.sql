-- Catalogue snapshot for the builder dry run (#1347): published variants, builder attributes, prices
-- and stock state. No customer or order data. Run read-only: psql -At -f snapshot.sql > snapshot.json

select coalesce(json_agg(row_to_json(t)),'[]'::json) from (
select p.id as product_id, p.external_id, v.id as variant_id, p.handle, p.title, v.sku, p.thumbnail, b.name as brand,
  coalesce(vpi.call_for_price,false) as call_for_price,
  (select pr.amount from product_variant_price_set vps join price pr on pr.price_set_id=vps.price_set_id where vps.variant_id=v.id and pr.deleted_at is null and pr.price_list_id is null and pr.currency_code='bdt' order by pr.amount limit 1) as price,
  v.manage_inventory,
  (select coalesce(json_agg(json_build_object('req',pvi.required_quantity,'avail',(select coalesce(sum(il.stocked_quantity-il.reserved_quantity),0) from inventory_level il where il.inventory_item_id=pvi.inventory_item_id and il.deleted_at is null))),'[]'::json) from product_variant_inventory_item pvi where pvi.variant_id=v.id and pvi.deleted_at is null) as inv,
  vc.cost_amount as cost,
  (select coalesce(json_object_agg(a.key, case a.type when 'number' then to_json(av.value_number) when 'boolean' then to_json(av.value_bool) when 'enum_multi' then to_json(av.value_list) else to_json(av.value_text) end),'{}'::json) from product_attribute_value av join attribute a on a.id=av.attribute_id where av.product_id=p.id and av.deleted_at is null) as attributes,
  (select string_agg(c.handle,',') from product_category_product pcp join product_category c on c.id=pcp.product_category_id where pcp.product_id=p.id) as cats
from product p join product_variant v on v.product_id=p.id and v.deleted_at is null
left join product_product_brand_brand pb on pb.product_id=p.id and pb.deleted_at is null left join brand b on b.id=pb.brand_id
left join variant_price_info vpi on vpi.variant_id=v.id and vpi.deleted_at is null
left join variant_cost vc on vc.variant_id=v.id and vc.deleted_at is null
where p.deleted_at is null and p.status='published') t;
