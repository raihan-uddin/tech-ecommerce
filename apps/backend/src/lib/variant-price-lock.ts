import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withLocks } from "./stock-lock";

/** The lock's key for a variant, or for a price list. */
export const priceLockKey = (id: string) => `variant-price:${id}`;

/** The lock could not be taken in time: nothing was written (409, as StockBusyError). */
class PricesBusyError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
}
export const PRICES_BUSY_MESSAGE =
  "Another save of these prices is still running. Try again in a moment.";

/**
 * Runs `fn` while holding the variant's price lock (issue 2377), so every save of its prices reads,
 * checks and writes alone. Several variants, or a price list (its id), for Medusa's own price
 * routes (lib/price-margin-routes.ts) and the campaign fill. A save that has waited 3 seconds is
 * refused (409), nothing changed; saves of other variants do not wait.
 *
 * It is Medusa's locking module (Redis), not a Postgres advisory lock: that one keeps a database
 * connection for the length of `fn`, and `fn` needs connections of the same pool itself.
 *
 * - Redis away: no lock, so no price is saved (409 after 3 seconds).
 * - The lock is renewed while `fn` runs. If Redis goes away for a minute in the middle it is lost;
 *   the save itself is finished then, so its answer counts and the log says so.
 * - Giving the lock back needs Redis too: if Redis stops during a save, the price can be saved
 *   while the answer waits until Redis is back.
 */
export async function withVariantPriceLock<T>(
  container: MedusaContainer,
  id: string | string[],
  fn: () => Promise<T>,
  busyMessage = PRICES_BUSY_MESSAGE,
): Promise<T> {
  let done: { result: T } | undefined;
  try {
    return await withLocks(
      container,
      [id].flat().map(priceLockKey),
      async () => (done = { result: await fn() }).result,
      () => new PricesBusyError(busyMessage),
    );
  } catch (err) {
    if (!done) throw err;
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[prices] saved, but the price lock failed: ${(err as Error).name}`);
    return done.result;
  }
}
