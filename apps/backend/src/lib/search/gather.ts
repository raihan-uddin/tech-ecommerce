import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { JOB_ALERT } from "../job-alerts";
import { revalidateProducts } from "../storefront-revalidate";
import { dirtyProducts, type DirtyProducts } from "./dirty";
import { MeiliError, meiliConfig, noAnswer, searchHealthy } from "./meili";
import { syncSearchProducts } from "./sync";
import { failureOf } from "../db-failure";

/**
 * Works off the products that events marked (issue 2105), beside the event queue and never in
 * it: a slow or hanging search server then costs the freshness of search only, not the order
 * emails behind it. An import's thousands of events become a few index writes.
 *
 * One run at a time (in this process and, by the set's lock, across processes). A run takes the
 * set in parts; a part that fails is tried product by product. Two kinds of failure are kept
 * apart:
 *
 * - **Trouble of the whole run:** the search server does not answer or cannot be used (no
 *   connection, a time limit, a 5xx, a wrong key, no index, `/health` says no), or the database
 *   does not answer. Everything stays marked and all runs pause, one minute, doubling up to an
 *   hour, until a run gets through again.
 * - **One product fails** while the rest works (the server refuses its document, or the document
 *   cannot be built): that product goes to a set of its own with its own waiting time
 *   (`DirtyProducts.refuse`). It never pauses the others. Its seventh refusal in a row, after
 *   about an hour, is one alert line for the owner (`[jobs] ALERT`); the other tries are
 *   warnings.
 *
 * The storefront's pages do not wait for the search server: a product whose write failed has
 * its pages refreshed anyway; when a run ends in trouble, so has everything that still waits;
 * and while the runs pause every marked product is refreshed at once. The `search-flush` job starts a run every minute; the nightly reindex is the last net.
 */
export const PART = 200;
/** Events of one edit arrive together: wait this long for them before the first write. */
export const GATHER_MS = 200;
const PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 60 * 60_000;

let timer: NodeJS.Timeout | undefined;
let running: Promise<void> | undefined;
/** Runs in a row that did not reach the server, and until when the next one waits. */
let failures = 0;
let pausedUntil = 0;
/** Products whose pages were refreshed although the index write failed: once per change. */
const pagesTold = new Set<string>();

/** Marks products for the index and starts the gatherer shortly. Throws when the set cannot be written. */
export async function markSearchDirty(container: MedusaContainer, productIds: string[]) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return;
  await dirtyProducts().add(ids);
  // A new change: its page is refreshed again, also if an earlier write of it failed.
  for (const id of ids) pagesTold.delete(id);
  if (Date.now() < pausedUntil) {
    // No run until the pause ends: prices and stock on the pages must not wait for it.
    for (const id of ids) pagesTold.add(id);
    await revalidateProducts(container, ids);
    return;
  }
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    void flushSearch(container);
  }, GATHER_MS);
  timer.unref?.();
}

/**
 * Writes what is marked. With a run under way, another follows it. `force` ignores the pause
 * after a failure (tests). Never throws.
 */
export function flushSearch(
  container: MedusaContainer,
  options: { force?: boolean; set?: DirtyProducts } = {},
): Promise<void> {
  if (running) return running.then(() => flushSearch(container, options));
  if (!options.force && Date.now() < pausedUntil) return Promise.resolve();
  running = run(container, options.set ?? dirtyProducts()).finally(() => (running = undefined));
  return running;
}

/** Nothing is marked, no run is under way and none is about to start (tests wait for this). */
export async function searchGathered(set: DirtyProducts = dirtyProducts()): Promise<boolean> {
  return !timer && !running && (await set.waiting()) === 0;
}

/** Thrown inside a run when the server, not a product, is the trouble. */
class ServerTrouble extends Error {
  constructor(
    message: string,
    /** The products of the part that were not written. */
    readonly left: string[],
  ) {
    super(message);
  }
}

async function run(container: MedusaContainer, set: DirtyProducts) {
  let logger: Logger;
  try {
    logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  } catch {
    // The server is shutting down (a disposed container resolves nothing). What is marked stays
    // in the set, for the next start.
    return;
  }
  let reached = true;
  let release: (() => Promise<void>) | null = null;
  try {
    release = await set.lock();
    if (!release) return; // another worker is at it; what it leaves, the next run takes
    await set.recover();
    await set.due();
    for (;;) {
      const ids = await set.take(PART);
      if (!ids.length) break;
      try {
        await writePart(container, ids, set);
      } catch (err) {
        await set.back(err instanceof ServerTrouble ? err.left : ids).catch(() => {});
        throw err;
      }
    }
  } catch (err) {
    reached = false;
    logger.warn(`[search] gathering stopped: ${failureOf(err)}`);
    // The pause can last an hour: the pages of everything that still waits are refreshed now.
    await pagesOf(container, await set.ids().catch(() => [])).catch(() => {});
  } finally {
    if (reached) {
      failures = 0;
      pausedUntil = 0;
    } else {
      failures += 1;
      pausedUntil = Date.now() + Math.min(PAUSE_MS * 2 ** (failures - 1), MAX_PAUSE_MS);
    }
    await release?.().catch(() => {});
  }
}

/** The pages of products that were not written: stock and price there come from the Store API. */
async function pagesOf(container: MedusaContainer, ids: string[]) {
  const untold = ids.filter((id) => !pagesTold.has(id));
  for (const id of untold) pagesTold.add(id);
  for (let i = 0; i < untold.length; i += PART)
    await revalidateProducts(container, untold.slice(i, i + PART));
}

/** Whether the database answers at all. */
async function databaseAnswers(container: MedusaContainer): Promise<boolean> {
  try {
    await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw("select 1");
    return true;
  } catch {
    return false;
  }
}

/**
 * Whose fault a failed write is. The run's: the search server gives no answer about the
 * documents (`noAnswer`) or says it is not well, or the error is not the search server's and
 * the database does not answer either. Otherwise the product's.
 */
async function runTrouble(container: MedusaContainer, err: unknown, askHealth: boolean) {
  if (noAnswer(err)) return true;
  const cfg = meiliConfig();
  if (!(err instanceof MeiliError)) return !(await databaseAnswers(container));
  return askHealth && !!cfg && !(await searchHealthy(cfg));
}

/**
 * Writes one part. A product that fails on its own goes to the refused set; throws ServerTrouble
 * when the whole run is in trouble (the caller returns what is left to the waiting set).
 */
async function writePart(container: MedusaContainer, ids: string[], set: DirtyProducts) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const written = async (part: string[]) => {
    await syncSearchProducts(container, part);
    await set.done(part);
    for (const id of part) pagesTold.delete(id);
    await revalidateProducts(container, part);
  };
  const trouble = async (err: unknown, left: string[]) => {
    await pagesOf(container, left);
    return new ServerTrouble(
      `${left.length} products not indexed, the search server or the database does not answer: ` +
        (err as Error).message,
      left,
    );
  };
  try {
    await written(ids);
    return;
  } catch (err) {
    if (await runTrouble(container, err, true)) throw await trouble(err, ids);
    if (ids.length === 1) {
      await refuse(container, set, ids[0]!, err);
      return;
    }
    logger.warn(`[search] a write of ${ids.length} products failed, trying one by one`);
  }
  // One by one: a single bad product must not hold back the rest.
  let inARow = 0;
  for (const [i, id] of ids.entries()) {
    try {
      await written([id]);
      inARow = 0;
    } catch (err) {
      inARow += 1;
      // After two failures in a row the server is asked, instead of guessing.
      if (await runTrouble(container, err, inARow >= 2)) throw await trouble(err, ids.slice(i));
      await refuse(container, set, id, err);
    }
  }
}

/** How many refusals in a row (about an hour of tries) make the one alert line for the owner. */
export const ALERT_AT_REFUSAL = 7;

async function refuse(container: MedusaContainer, set: DirtyProducts, id: string, err: unknown) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const [n] = await set.refuse([id]);
  if (n === ALERT_AT_REFUSAL) {
    // Once, until the product is written (that forgets the count). Ids only: no error text.
    logger.error(`${JOB_ALERT} search: a product cannot be indexed after ${n} tries: ids=${id}`);
  }
  logger.warn(
    `[search] a product that cannot be indexed (try ${n}): ${id}: ${(err as Error).message}`,
  );
  await pagesOf(container, [id]);
}

/** For tests: forget the pause and what was told. */
export function resetSearchGathering() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  failures = 0;
  pausedUntil = 0;
  pagesTold.clear();
}
