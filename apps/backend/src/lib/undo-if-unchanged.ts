import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

// The undo of a failed save, for one row of our own tables (issue 2043): it happens only if
// nobody has saved the row since. The mark of a save is the row's `updated_at`, which
// `markSaved` writes anew with every save, also when the save changed no value. Table and
// column names here are names from our own code, never from a request.

type Pg = {
  raw(sql: string, bindings: unknown[]): Promise<{ rows: { id: string; updated_at: Date }[] }>;
};
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

// Medusa writes `updated_at` in milliseconds, the database in microseconds.
const AT = `date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', ?::timestamptz)`;
const iso = (at: Date | string) => new Date(at).toISOString();

/** A row as a save left it. */
export type SavedMark = { id: string; left_at: string };

/**
 * Marks the row a save has just written, and answers the mark. The row is found by `column`
 * (`id`, or another unique column such as `user_id`). With `ifLeftAt` (the `updated_at` the save
 * got back) the mark is written only if the row is still at that moment; if somebody else saved
 * in between, their mark stays and the answer is the older one, so the undo will not happen.
 * Without it, call under a lock that every writer of the row takes. Null: no such row.
 */
export async function markSaved(
  container: MedusaContainer,
  table: string,
  column: string,
  value: string,
  ifLeftAt?: Date | string,
): Promise<SavedMark | null> {
  const { rows } = await pgOf(container).raw(
    `update "${table}" set updated_at = now()
      where "${column}" = ? and deleted_at is null ${ifLeftAt ? `and ${AT}` : ""}
      returning id, updated_at`,
    ifLeftAt ? [value, iso(ifLeftAt)] : [value],
  );
  const row = rows[0];
  if (row) return { id: row.id, left_at: iso(row.updated_at) };
  return ifLeftAt && column === "id" ? { id: value, left_at: iso(ifLeftAt) } : null;
}

/** Whether nobody has saved the row since `mark`. Only a guard under a lock all writers take. */
export async function stillAsSaved(container: MedusaContainer, table: string, mark: SavedMark) {
  const { rows } = await pgOf(container).raw(
    `select id, updated_at from "${table}" where id = ? and deleted_at is null and ${AT}`,
    [mark.id, mark.left_at],
  );
  return rows.length > 0;
}

export type UndoTarget = SavedMark & {
  table: string;
  /** The columns to put back; null when this save created the row, which is then deleted. */
  restore: Record<string, unknown> | null;
  /** For the log line: what was saved and by whom, with ids only. */
  what: string;
};

/**
 * Puts the earlier values back only if the row still carries this save's mark. Somebody else's
 * save in between stays, and the log says that the failed save was not undone. The comparison
 * and the write are one statement, so no save can come between them. Returns whether the row was
 * put back.
 */
export async function undoIfStillAsLeft(
  container: MedusaContainer,
  { table, id, left_at, restore, what }: UndoTarget,
): Promise<boolean> {
  const columns = Object.keys(restore ?? {});
  const where = `id = ? and deleted_at is null and ${AT}`;
  const { rows } = restore
    ? await pgOf(container).raw(
        `update "${table}" set ${columns.map((c) => `"${c}" = ?`).join(", ")}, updated_at = now()
          where ${where} returning id, updated_at`,
        [...columns.map((c) => restore[c] ?? null), id, iso(left_at)],
      )
    : await pgOf(container).raw(`delete from "${table}" where ${where} returning id, updated_at`, [
        id,
        iso(left_at),
      ]);
  if (rows.length) return true;
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(`[undo] a failed save of ${what} was not undone: it was saved again since`);
  return false;
}
