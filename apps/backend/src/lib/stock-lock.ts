import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

// One lock for every stock write (issue 1622). The key is the inventory item id, with no prefix,
// because that is the key Medusa's own stock writes already take: its inventory adjustment step
// (fulfilment created or cancelled, return received) and its reservation steps (checkout) run
// under `locking.execute(<inventory item ids>)`. A key of our own, per item and location, would
// leave those writes outside the lock.

/** Shown to staff (বাংলা in src/admin/lib/sdk.ts). */
export const STOCK_BUSY_MESSAGE =
  "Someone else is changing this stock right now. Try again in a moment.";

/**
 * The lock could not be taken in time: nothing was written. Medusa's error handler answers an
 * error of this shape (`status`, `statusCode`, `expose`) as that status with its own message; a
 * MedusaError CONFLICT would be answered 409 with Medusa's fixed text instead.
 */
export class StockBusyError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
  constructor() {
    super(STOCK_BUSY_MESSAGE);
  }
}

// The time spent waiting for taken keys, all keys together. Shorter than the 5 s Medusa's own
// steps wait, so a staff stock write gives way (409, try again) before a checkout or a fulfilment
// waiting for the same product fails. The providers wait at least 1 s for a key, so the last key
// can add up to that. Taking a free key (one round trip, under FREE_MS) does not count: a stock
// count of thousands of products must not run out of time on its own.
const WAIT_MS = 3000;
const FREE_MS = 50;

/**
 * Runs `job` alone on these inventory items: read the stock levels inside it, then write. Run a
 * whole workflow in it, so its compensation is covered too. Throws StockBusyError (409) when the
 * items cannot all be taken after waiting WAIT_MS in all.
 */
export const withStockLock = <T>(
  container: MedusaContainer,
  inventoryItemIds: string[],
  job: () => Promise<T>,
): Promise<T> => withLocks(container, inventoryItemIds, job, () => new StockBusyError());

/**
 * Runs `job` while holding all `ids`. Keys are taken one at a time in sorted order (the locking
 * providers take a list of keys in the order given, or all at once, and keep what they got while
 * they wait), so two jobs that share keys cannot deadlock. Throws `busy()` when they cannot all be
 * taken after waiting WAIT_MS in all; `job` has not started then.
 */
export async function withLocks<T>(
  container: MedusaContainer,
  ids: string[],
  job: () => Promise<T>,
  busy: () => Error,
): Promise<T> {
  const locking = container.resolve(Modules.LOCKING);
  const keys = [...new Set(ids)].sort();
  let waited = 0;
  let started = false;
  const run = keys.reduceRight<() => Promise<T>>(
    (inner, key) => () => {
      if (waited >= WAIT_MS) throw busy();
      const asked = Date.now();
      const taken = () => {
        const took = Date.now() - asked;
        if (took > FREE_MS) waited += took;
        return inner();
      };
      return locking.execute(key, taken, { timeout: Math.ceil((WAIT_MS - waited) / 1000) });
    },
    () => {
      started = true;
      return job();
    },
  );
  try {
    return await run();
  } catch (err) {
    throw started ? err : busy();
  }
}
