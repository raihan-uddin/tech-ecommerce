import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Pg = { raw: (sql: string, bindings?: readonly unknown[]) => Promise<{ rowCount: number }> };

/**
 * Replaces a shop setting's whole value. The module's `updateShopSettings` deep-merges JSON
 * objects, so a key missing from the new value (a cleared optional field, a product dropped from
 * a map) would stay. Arrays and scalars were already replaced. The row, its id and key are kept.
 * `CAST` instead of `::` so knex does not read the cast as a named binding.
 * With `base` (the value the caller started from) the row is replaced only while it still holds
 * that value. Returns whether it was replaced.
 */
export async function replaceSettingValue(
  container: MedusaContainer,
  id: string,
  value: Record<string, unknown>,
  updatedBy?: string | null,
  base?: Record<string, unknown> | null,
): Promise<boolean> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const by = updatedBy === undefined ? "" : ", updated_by = ?";
  const still = base === undefined ? "" : " and value = CAST(? AS jsonb)";
  const { rowCount } = await pg.raw(
    `update shop_setting set value = CAST(? AS jsonb)${by}, updated_at = now() where id = ? and deleted_at is null${still}`,
    [
      JSON.stringify(value),
      ...(updatedBy === undefined ? [] : [updatedBy]),
      id,
      ...(base === undefined ? [] : [JSON.stringify(base)]),
    ],
  );
  return rowCount > 0;
}
