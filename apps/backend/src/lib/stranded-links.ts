import type { LinkDefinition, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

type Row = { name: string; left_module: string; left_id: string; right_id: string };
type Pg = { raw(sql: string): Promise<{ rows: Row[] }> };

/**
 * Links that point to something deleted (issue 2027): a sales channel to a stock location, or a
 * stock location to its delivery or pickup. They stay behind when the server stops in the middle
 * of a delete. No screen shows them. The runbook docs/runbooks/deleted-locations.md has the same
 * query for psql.
 */
export async function strandedLinks(container: MedusaContainer): Promise<Row[]> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw(
    `select coalesce(s.name, l.stock_location_id) as name, 'sales_channel' as left_module,
            l.sales_channel_id as left_id, l.stock_location_id as right_id
       from sales_channel_stock_location l
       left join stock_location s on s.id = l.stock_location_id
      where l.deleted_at is null and (s.id is null or s.deleted_at is not null)
      union all
     select coalesce(f.name, l.fulfillment_set_id), 'stock_location',
            l.stock_location_id, l.fulfillment_set_id
       from location_fulfillment_set l
       left join fulfillment_set f on f.id = l.fulfillment_set_id
      where l.deleted_at is null and (f.id is null or f.deleted_at is not null)
      order by 1`,
  );
  return rows;
}

/** Removes those links, nothing else; the deleted location or delivery stays deleted. */
export async function removeStrandedLinks(container: MedusaContainer, rows: Row[]) {
  if (!rows.length) return;
  await container.resolve(ContainerRegistrationKeys.LINK).dismiss(
    rows.map((r): LinkDefinition =>
      r.left_module === "sales_channel"
        ? {
            [Modules.SALES_CHANNEL]: { sales_channel_id: r.left_id },
            [Modules.STOCK_LOCATION]: { stock_location_id: r.right_id },
          }
        : {
            [Modules.STOCK_LOCATION]: { stock_location_id: r.left_id },
            [Modules.FULFILLMENT]: { fulfillment_set_id: r.right_id },
          },
    ),
  );
}
