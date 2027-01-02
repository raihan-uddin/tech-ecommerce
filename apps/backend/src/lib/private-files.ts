import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId, Modules } from "@medusajs/framework/utils";
import { CUSTOMER_FILE } from "../modules/file-r2/service";

// Private files whose record is gone or blanked (issue 1927): attachments of contact tickets and
// PDFs of quotations. Their keys go on a list (`private_file_deletion`, demand module) in the same
// transaction that takes them off the record; the file is deleted after the commit, and the job
// `delete-private-files` tries again until it is gone. An order export goes on it when it is made,
// with the time when it is to be deleted (issue 2524).

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/** Files one run of the job takes, the longest untried first. */
const BATCH = 100;
/** So many failures in a row end a run of the job: the storage is down. */
const FAILURES_IN_A_ROW = 5;

/**
 * Puts files on the list, inside the caller's transaction. Returns their keys. `deleteAfter`: the
 * job leaves them alone until then.
 */
export async function listPrivateFiles(
  trx: unknown,
  keys: unknown[],
  deleteAfter: Date | null = null,
): Promise<string[]> {
  const files = [...new Set(keys.filter((k): k is string => typeof k === "string" && !!k))];
  for (const key of files) {
    await (trx as Pg).raw(
      `insert into private_file_deletion (id, file_key, delete_after) values (?, ?, ?)
       on conflict (file_key) where deleted_at is null do nothing`,
      [generateEntityId(undefined, "pfdel"), key, deleteAfter],
    );
  }
  return files;
}

/**
 * Deletes files that are on the list and takes each one off it when it is gone. Call it after the
 * commit. Never throws: what fails stays listed. Somebody may be waiting for the answer, so the
 * first failure leaves the rest to the job.
 */
export async function deletePrivateFiles(
  container: MedusaContainer,
  keys: string[],
  failuresInARow = 1,
) {
  const pg = pgOf(container);
  const files = container.resolve(Modules.FILE);
  let deleted = 0;
  let failed = 0;
  let inARow = 0;
  let why = "";
  for (const key of keys) {
    if (inARow >= failuresInARow) break;
    try {
      if (!CUSTOMER_FILE.test(key))
        throw new Error("not a private file of a ticket, quotation or order export");
      await files.deleteFiles(key);
      await pg.raw(`delete from private_file_deletion where file_key = ?`, [key]);
      deleted++;
      inARow = 0;
    } catch (err) {
      failed++;
      inARow++;
      why = (err as Error).name + ": " + (err as Error).message;
      // Behind the others, so files that keep failing do not hold up newer ones.
      await pg
        .raw(
          `update private_file_deletion set updated_at = now()
            where file_key = ? and deleted_at is null`,
          [key],
        )
        .catch(() => undefined);
    }
  }
  if (failed) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `[private files] ${keys.length - deleted} not deleted yet, tried again every hour. Last reason: ${why}`,
      );
  }
  return { deleted, failed };
}

/** For a file whose record was never saved: listed and deleted at once. Never throws. */
export async function dropPrivateFile(container: MedusaContainer, key: string): Promise<void> {
  try {
    await listPrivateFiles(pgOf(container), [key]);
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[private files] could not list a file to delete: ${(err as Error).name}`);
  }
  await deletePrivateFiles(container, [key]);
}

/** For a listed file that is to go before its `delete_after`. Never throws. */
export async function deleteListedFileNow(container: MedusaContainer, key: string): Promise<void> {
  // First, so that the job tries again soon when it cannot be deleted now.
  await pgOf(container)
    .raw(`update private_file_deletion set delete_after = null where file_key = ?`, [key])
    .catch(() => undefined);
  await deletePrivateFiles(container, [key]);
}

/** One run of the job. */
export async function retryPrivateFiles(container: MedusaContainer) {
  const { rows } = await pgOf(container).raw(
    `select file_key from private_file_deletion 
      where deleted_at is null and (delete_after is null or delete_after <= now())
      order by updated_at, id limit ?`,
    [BATCH],
  );
  return deletePrivateFiles(
    container,
    rows.map((r) => String(r.file_key)),
    FAILURES_IN_A_ROW,
  );
}

/** How many files wait for more than a day: something is wrong with the storage. */
export async function privateFilesWaiting(container: MedusaContainer): Promise<number> {
  const { rows } = await pgOf(container).raw(
    `select count(*)::int as n from private_file_deletion
      where deleted_at is null and coalesce(delete_after, created_at) < now() - interval '1 day'`,
  );
  return Number(rows[0]!.n);
}
