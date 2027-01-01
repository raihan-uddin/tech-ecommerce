import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { buildAuditFilters, type AuditFilterInput } from "./export";

type Pg = { raw: <T>(sql: string, bindings: unknown[]) => Promise<{ rows: T[] }> };

/** Every filter of the log and its export, `product_id` too. */
export async function auditFilters(container: MedusaContainer, q: AuditFilterInput) {
  const filters = buildAuditFilters(q);
  if (q.product_id) filters.$and = [await productEntriesFilter(container, q.product_id)];
  return filters;
}

/**
 * The audit log filter for everything recorded about one product (issue 2437): prices and sales are
 * kept under the variant's id, stock under the stock item's id or `<item>:<location>`, reorder
 * levels under `<variant>:<location>` or `<variant>:all`. Stock counts and expected deliveries have
 * an id of their own and name the item or the variant in `after`.
 *
 * Deleted variants and unlinked stock items (counting switched off) count too, so their history
 * stays; an item that only another product uses now is not this product's any more.
 *
 * Every part names its entity types and whole ids: the index is on (entity_type, entity_id).
 */
async function productEntriesFilter(
  container: MedusaContainer,
  productId: string,
): Promise<Record<string, unknown>> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const ids = async (sql: string, bindings: unknown[]) =>
    (await pg.raw<{ id: string }>(sql, bindings)).rows.map((r) => r.id);
  const variants = await ids("select id from product_variant where product_id = ?", [productId]);
  const items = await ids(
    `select distinct l.inventory_item_id as id from product_variant_inventory_item l
      where l.variant_id = any(?)
        and (l.deleted_at is null
             or not exists (select 1 from product_variant_inventory_item o
                             where o.inventory_item_id = l.inventory_item_id
                               and o.deleted_at is null and o.variant_id <> all(?)))`,
    [variants, variants],
  );
  const locations = await ids("select id from stock_location", []);
  const at = (owners: string[], places: string[]) =>
    owners.flatMap((id) => places.map((place) => `${id}:${place}`));
  return {
    $or: [
      // `product_variant`: the variants' own batch save is kept under the product.
      { entity_type: ["product", "products", "product_variant"], entity_id: productId },
      { entity_type: ["product_variant", "variants"], entity_id: variants },
      { entity_type: "reorder_point", entity_id: at(variants, [...locations, "all"]) },
      // `inventory_level`: one item's batch save is kept under the item.
      { entity_type: ["inventory_item", "inventory-items", "inventory_level"], entity_id: items },
      { entity_type: "inventory_level", entity_id: at(items, locations) },
      { entity_type: "stock_count", after: { inventory_item_id: { $in: items } } },
      { entity_type: "expected_restock", after: { variant_id: { $in: variants } } },
    ],
  };
}
