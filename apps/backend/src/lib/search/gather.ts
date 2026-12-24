import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { revalidateProducts } from "../storefront-revalidate";
import { dirtyProducts, type DirtyProducts } from "./dirty";
import { syncSearchProducts } from "./sync";

/**
 * Works off the products that events marked (issue 2105), beside the event queue and never in
 * it: a slow or hanging search server then costs the freshness of search only, not the order
 * emails behind it. An import's thousands of events become a few index writes.
 *
 * One run at a time (in this process and, by the set's lock, across processes). A run takes the
 * set in parts; a part that fails is tried product by product, so one bad product does not hold
 * back the others. What could not be written stays in the set, and the next run waits: one
 * minute, doubling up to an hour, until a run ends clean. The `search-flush` job starts a run
 * every minute; the nightly reindex remains the last net.
 */
export const PART = 200;
/** Events of one edit arrive together: wait this long for them before the first write. */
export const GATHER_MS = 200;
const PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 60 * 60_000;

let timer: NodeJS.Timeout | undefined;
let running: Promise<void> | undefined;
let failures = 0;
let pausedUntil = 0;
/** Products whose pages were refreshed although the index write failed: once per failure. */
const pagesTold = new Set<string>();

/** Marks products for the index and starts the gatherer shortly. Throws when the set cannot be written. */
export async function markSearchDirty(container: MedusaContainer, productIds: string[]) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return;
  await dirtyProducts().add(ids);
  if (timer || Date.now() < pausedUntil) return;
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

async function run(container: MedusaContainer, set: DirtyProducts) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const failed: string[] = [];
  let stopped = false;
  let release: (() => Promise<void>) | null = null;
  try {
    release = await set.lock();
    if (!release) return; // another worker is at it; what it leaves, the next run takes
    await set.recover();
    for (;;) {
      const ids = await set.take(PART);
      if (!ids.length) break;
      const bad = await writePart(container, ids, set);
      failed.push(...bad);
      // Nothing of the part could be written: the server, not a product. Stop here.
      if (bad.length === ids.length) break;
    }
  } catch (err) {
    logger.warn(`[search] gathering stopped: ${(err as Error).message}`);
    stopped = true;
  } finally {
    if (stopped || failed.length) {
      failures += 1;
      pausedUntil = Date.now() + Math.min(PAUSE_MS * 2 ** (failures - 1), MAX_PAUSE_MS);
    } else {
      failures = 0;
      pausedUntil = 0;
    }
    await set.back(failed).catch(() => {});
    await release?.().catch(() => {});
  }
}

/** Writes one part; returns the ids that could not be written (still in the working set). */
async function writePart(container: MedusaContainer, ids: string[], set: DirtyProducts) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const written = async (part: string[]) => {
    await syncSearchProducts(container, part);
    await set.done(part);
    for (const id of part) pagesTold.delete(id);
    await revalidateProducts(container, part);
  };
  try {
    await written(ids);
    return [];
  } catch (err) {
    logger.warn(`[search] ${ids.length} products not indexed: ${(err as Error).message}`);
  }
  // One by one: a single bad product must not hold back the rest. Two failures in a row
  // without a success mean the server is the trouble: the rest is not tried.
  const bad: string[] = [];
  const why: string[] = [];
  let ok = 0;
  for (const [i, id] of ids.entries()) {
    if (ids.length === 1 || (bad.length >= 2 && !ok)) {
      bad.push(...ids.slice(i));
      break;
    }
    try {
      await written([id]);
      ok += 1;
    } catch (err) {
      bad.push(id);
      why.push(`${id}: ${(err as Error).message}`);
    }
  }
  if (ok) logger.error(`[search] products that cannot be indexed: ${why.join("; ")}`);
  // Stock and price on a product page come from the Store API: refresh those pages anyway,
  // once; the listings follow when the index has caught up.
  const untold = bad.filter((id) => !pagesTold.has(id));
  for (const id of untold) pagesTold.add(id);
  await revalidateProducts(container, untold);
  return bad;
}

/** For tests: forget the pause and what was told. */
export function resetSearchGathering() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  failures = 0;
  pausedUntil = 0;
  pagesTold.clear();
}
