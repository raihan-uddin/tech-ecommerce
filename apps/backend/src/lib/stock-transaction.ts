import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";

type Row = Record<string, unknown>;
export type StockTransaction = {
  raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }>;
};

export type LockedLevel = {
  inventory_item_id: string;
  location_id: string;
  /** Null: the product has no stock level at this location yet. */
  id: string | null;
  stocked: number;
  reserved: number;
};

/**
 * One database transaction for a stock change and what belongs to it (issues 2018 and 2019): all of
 * it is saved, or nothing, also when the server stops in the middle. Run it under `withStockLock`.
 * In this order: `lockLevels`, the checks, the changes, and the activity entry LAST: writing an
 * entry holds up every other one in the shop until the commit. No events and no other calls in
 * here; they follow the commit (`stockChanged`).
 */
export const inStockTransaction = <T>(
  container: MedusaContainer,
  work: (trx: StockTransaction) => Promise<T>,
): Promise<T> =>
  (
    container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
      transaction(work: (trx: StockTransaction) => Promise<T>): Promise<T>;
    }
  ).transaction(work);

/** One item's levels at these locations, in that order, locked until the end of the transaction. */
export async function lockLevels(
  trx: StockTransaction,
  inventory_item_id: string,
  locationIds: string[],
): Promise<LockedLevel[]> {
  const { rows } = await trx.raw(
    `select id, location_id, stocked_quantity, reserved_quantity from inventory_level
      where inventory_item_id = ? and location_id = any(?) and deleted_at is null
      order by id for update`,
    [inventory_item_id, locationIds],
  );
  return locationIds.map((location_id) => {
    const row = rows.find((r) => r.location_id === location_id);
    return {
      inventory_item_id,
      location_id,
      id: (row?.id as string | undefined) ?? null,
      stocked: Number(row?.stocked_quantity ?? 0),
      reserved: Number(row?.reserved_quantity ?? 0),
    };
  });
}

/** Sets the units in stock. Medusa keeps every number twice: as itself and as `raw_`. */
export async function setStocked(trx: StockTransaction, level: LockedLevel, units: number) {
  const raw = (value: number) => JSON.stringify({ value: String(value), precision: 20 });
  if (level.id) {
    await trx.raw(
      `update inventory_level
          set stocked_quantity = ?, raw_stocked_quantity = ?::jsonb, updated_at = now()
        where id = ?`,
      [units, raw(units), level.id],
    );
    return;
  }
  await trx.raw(
    `insert into inventory_level (id, inventory_item_id, location_id, stocked_quantity,
       raw_stocked_quantity, raw_reserved_quantity, raw_incoming_quantity)
     values (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb)`,
    [
      generateEntityId(undefined, "ilev"),
      level.inventory_item_id,
      level.location_id,
      units,
      raw(units),
      raw(0),
      raw(0),
    ],
  );
}
