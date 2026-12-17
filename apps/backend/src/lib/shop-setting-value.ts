import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Pg = { raw: (sql: string, bindings?: readonly unknown[]) => Promise<unknown> };

/**
 * Replaces a shop setting's whole value. The module's `updateShopSettings` deep-merges JSON
 * objects, so a key missing from the new value (a cleared optional field, a product dropped from
 * a map) would stay. Arrays and scalars were already replaced. The row, its id and key are kept.
 * `CAST` instead of `::` so knex does not read the cast as a named binding.
 */
export async function replaceSettingValue(
  container: MedusaContainer,
  id: string,
  value: Record<string, unknown>,
  updatedBy?: string | null,
): Promise<void> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const by = updatedBy === undefined ? "" : ", updated_by = ?";
  await pg.raw(
    `update shop_setting set value = CAST(? AS jsonb)${by}, updated_at = now() where id = ? and deleted_at is null`,
    updatedBy === undefined ? [JSON.stringify(value), id] : [JSON.stringify(value), updatedBy, id],
  );
}
