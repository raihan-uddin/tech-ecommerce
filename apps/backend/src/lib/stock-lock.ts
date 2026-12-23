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

// Shorter than the 5 s Medusa's own steps wait, so a staff stock write gives way (409, try
// again) before a checkout or a fulfilment waiting for the same product fails.
const WAIT_SECONDS = 3;

/**
 * Runs `job` alone on these inventory items: read the stock levels inside it, then write. Run a
 * whole workflow in it, so its compensation is covered too. Keys are taken one at a time in
 * sorted order (the locking providers take a list of keys in the order given, or all at once,
 * and keep what they got while they wait), so two writes that share items cannot deadlock.
 * Throws StockBusyError (409) when an item stays locked for WAIT_SECONDS.
 */
export async function withStockLock<T>(
  container: MedusaContainer,
  inventoryItemIds: string[],
  job: () => Promise<T>,
): Promise<T> {
  const locking = container.resolve(Modules.LOCKING);
  const keys = [...new Set(inventoryItemIds)].sort();
  let started = false;
  const run = keys.reduceRight<() => Promise<T>>(
    (inner, key) => () => locking.execute(key, inner, { timeout: WAIT_SECONDS }),
    () => {
      started = true;
      return job();
    },
  );
  try {
    return await run();
  } catch (err) {
    throw started ? err : new StockBusyError();
  }
}
