import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";

type Part = { inventory_item_id: string; required_quantity: number; exists: boolean };
type Pg = { raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Part[] }> };

/**
 * `POST /admin/products/:id/variants/:variant_id {manage_inventory: true}` (issue 2317): gives a
 * variant that was counted before its own stock items back, with their numbers.
 *
 * Switching counting off only unlinks the items. Medusa then makes a new item with the variant's
 * SKU when counting goes on again, which the old item with that SKU refuses: a 400 every time, and
 * a kit would lose its parts. So the links of the last unlinking are made again first (Medusa
 * leaves a variant that has items alone). A variant that never had any is Medusa's to handle.
 * The stock levels are not touched.
 */
export async function countAgainWithOwnItems(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as { manage_inventory?: unknown } | undefined;
  if (body?.manage_inventory !== true) return next();
  const { id, variant_id } = req.params;
  try {
    const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    const { rows: parts } = await pg.raw(
      `select l.inventory_item_id, l.required_quantity, i.id is not null as "exists"
         from product_variant_inventory_item l
         join product_variant v on v.id = l.variant_id and v.product_id = ? and v.deleted_at is null
         left join inventory_item i on i.id = l.inventory_item_id and i.deleted_at is null
        where l.variant_id = ?
          and l.deleted_at = (select max(deleted_at) from product_variant_inventory_item
                               where variant_id = l.variant_id)
          and not exists (select 1 from product_variant_inventory_item
                           where variant_id = l.variant_id and deleted_at is null)`,
      [id, variant_id],
    );
    const kept = parts.filter((p) => p.exists);
    if (kept.length && kept.length < parts.length) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "A part of this kit was deleted. Choose its parts again under Manage inventory items.",
      );
    }
    if (kept.length) {
      await req.scope.resolve(ContainerRegistrationKeys.LINK).create(
        kept.map((p) => ({
          [Modules.PRODUCT]: { variant_id },
          [Modules.INVENTORY]: { inventory_item_id: p.inventory_item_id },
          data: { required_quantity: p.required_quantity },
        })),
      );
    }
  } catch (err) {
    return next(err);
  }
  next();
}
