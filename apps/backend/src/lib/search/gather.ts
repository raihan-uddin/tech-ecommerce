import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { revalidateProducts } from "../storefront-revalidate";
import { dirtyProducts, type DirtyProducts } from "./dirty";
import { meiliConfig, noAnswer, searchHealthy } from "./meili";
import { syncSearchProducts } from "./sync";

/**
 * Works off the products that events marked (issue 2105), beside the event queue and never in
 * it: a slow or hanging search server then costs the freshness of search only, not the order
 * emails behind it. An import's thousands of events become a few index writes.
 *
 * One run at a time (in this process and, by the set's lock, across processes). A run takes the
 * set in parts; a part that fails is tried product by product. Two kinds of failure are kept
 * apart:
 *
 * - **The server does not answer** (no connection, a time limit, a 5xx, or `/health` says no):
 *   everything stays marked and all runs pause, one minute, doubling up to an hour, until a run
 *   reaches the server again.
 * - **The server refuses one product** while it answers: that product goes to a set of its own
 *   with its own waiting time (`DirtyProducts.refuse`). It never pauses the others.
 *
 * The storefront's pages do not wait for the search server: a product whose write failed has
 * its pages refreshed anyway, and while the runs pause every marked product is refreshed at
 * once. The `search-flush` job starts a run every minute; the nightly reindex is the last net.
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
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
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
    logger.warn(`[search] gathering stopped: ${(err as Error).message}`);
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

/**
 * Writes one part. Products the server refuses go to the refused set; throws ServerTrouble
 * when the server does not answer (the caller returns the part to the waiting set).
 */
async function writePart(container: MedusaContainer, ids: string[], set: DirtyProducts) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const cfg = meiliConfig();
  const written = async (part: string[]) => {
    await syncSearchProducts(container, part);
    await set.done(part);
    for (const id of part) pagesTold.delete(id);
    await revalidateProducts(container, part);
  };
  /** The pages of products that were not written: stock and price there come from the Store API. */
  const pagesOf = async (part: string[]) => {
    const untold = part.filter((id) => !pagesTold.has(id));
    for (const id of untold) pagesTold.add(id);
    await revalidateProducts(container, untold);
  };
  const serverTrouble = async (err: unknown, left: string[]) => {
    await pagesOf(left);
    return new ServerTrouble(
      `${left.length} products not indexed, the search server does not answer: ` +
        (err as Error).message,
      left,
    );
  };
  try {
    await written(ids);
    return;
  } catch (err) {
    if (noAnswer(err) || (cfg && !(await searchHealthy(cfg)))) throw await serverTrouble(err, ids);
    if (ids.length > 1)
      logger.warn(`[search] a write of ${ids.length} products failed, trying one by one`);
    else {
      await refuse(container, set, ids[0]!, err);
      return;
    }
  }
  // One by one: a single bad product must not hold back the rest.
  let inARow = 0;
  for (const [i, id] of ids.entries()) {
    try {
      await written([id]);
      inARow = 0;
    } catch (err) {
      inARow += 1;
      // No answer, or two in a row and the server says it is not well: not the product's fault.
      if (noAnswer(err) || (inARow >= 2 && cfg && !(await searchHealthy(cfg))))
        throw await serverTrouble(err, ids.slice(i));
      await refuse(container, set, id, err);
    }
  }
}

async function refuse(container: MedusaContainer, set: DirtyProducts, id: string, err: unknown) {
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .error(`[search] a product that cannot be indexed: ${id}: ${(err as Error).message}`);
  await set.refuse([id]);
  if (pagesTold.has(id)) return;
  pagesTold.add(id);
  await revalidateProducts(container, [id]);
}

/** For tests: forget the pause and what was told. */
export function resetSearchGathering() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  failures = 0;
  pausedUntil = 0;
  pagesTold.clear();
}
