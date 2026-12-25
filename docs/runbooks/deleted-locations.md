# Runbook: a deleted location that is still linked

**Use it when:** Settings → System status says "Deleted stock locations that are still linked", and once per shop after the release that fixes issue 2027.

When the server stops in the middle of deleting a stock location, or a location's delivery or pickup, the link to it can stay behind. No screen shows such a link. The deleted location stays deleted; only the link is removed here.

If the store seed has to run as well, remove the links here first, then run the seed.

Set `P`, `V` and `dc()` as in [README.md](README.md).

## 1. Is there one (read-only)

```sh
dc exec -e PGOPTIONS="-c default_transaction_read_only=on" postgres psql -U postgres -d medusa
```

```sql
select 'location' as deleted, coalesce(s.name, l.stock_location_id) as name, l.sales_channel_id as linked_from from public.sales_channel_stock_location l left join public.stock_location s on s.id = l.stock_location_id where l.deleted_at is null and (s.id is null or s.deleted_at is not null) union all select 'delivery or pickup', coalesce(f.name, l.fulfillment_set_id), l.stock_location_id from public.location_fulfillment_set l left join public.fulfillment_set f on f.id = l.fulfillment_set_id where l.deleted_at is null and (f.id is null or f.deleted_at is not null) order by 1 desc, 2;
```

No rows: nothing to do.

## 2. Remove the link

First a dry run: it lists the links and writes nothing. Then the same with `apply`. It removes only these links; a second run finds nothing.

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/stranded-links-repair.js
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/stranded-links-repair.js apply
```

The query of step 1 must now show no rows, and System status no longer names the location (it checks again after half a minute).
