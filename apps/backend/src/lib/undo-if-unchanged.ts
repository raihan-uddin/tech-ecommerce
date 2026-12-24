import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: unknown[] }> };

export type UndoTarget = {
  /** Table and columns are names from our own code, never from a request. */
  table: string;
  id: string;
  /** The row's `updated_at` as this save left it. */
  left_at: Date | string;
  /** The columns to put back; null when this save created the row, which is then deleted. */
  restore: Record<string, unknown> | null;
  /** For the log line: what was saved, with ids only. */
  what: string;
};

/**
 * The undo of a failed save, for one row (issue 2043): puts the earlier values back only if the
 * row is still as this save left it. Somebody else's save in between stays, and the log says that
 * the failed save was not undone. The comparison and the write are one statement, so no save can
 * come between them. Returns whether the row was put back.
 *
 * Not told apart: a second save of exactly the same values, which writes nothing.
 */
export async function undoIfStillAsLeft(
  container: MedusaContainer,
  { table, id, left_at, restore, what }: UndoTarget,
): Promise<boolean> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  // Medusa writes `updated_at` in milliseconds, the database default in microseconds.
  const stillAsLeft = `id = ? and deleted_at is null
    and date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', ?::timestamptz)`;
  const leftAt = new Date(left_at).toISOString();
  const columns = Object.keys(restore ?? {});
  const { rows } = restore
    ? await pg.raw(
        `update "${table}" set ${columns.map((c) => `"${c}" = ?`).join(", ")}, updated_at = now()
          where ${stillAsLeft} returning id`,
        [...columns.map((c) => restore[c] ?? null), id, leftAt],
      )
    : await pg.raw(`delete from "${table}" where ${stillAsLeft} returning id`, [id, leftAt]);
  if (rows.length) return true;
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(`[undo] a failed save of ${what} was not undone: it was saved again since`);
  return false;
}
