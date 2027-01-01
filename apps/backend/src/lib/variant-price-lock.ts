import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";

/** How long a price save waits for another save of the same variant before it is refused. */
const LOCK_WAIT = "10s";

type Knex = {
  transaction<T>(
    fn: (trx: { raw(sql: string, b?: unknown[]): Promise<unknown> }) => Promise<T>,
  ): Promise<T>;
};

/**
 * Runs `fn` while holding the variant's price lock (issue 2377): a Postgres advisory lock, held by
 * one connection for the length of `fn`. The shop price save (/shop-price) and the card price and
 * call for price save (/pricing) of one variant then run one at a time, so neither plans on what
 * the other is changing. A save that waits longer than `LOCK_WAIT` is refused (409), nothing
 * changed; saves of other variants do not wait. Several variants, or a price list (its id), for
 * Medusa's own price routes (lib/price-margin-routes.ts).
 */
export async function withVariantPriceLock<T>(
  container: MedusaContainer,
  variantId: string | string[],
  fn: () => Promise<T>,
): Promise<T> {
  // In one order, so that two saves of the same variants never wait for each other.
  const ids = [...new Set([variantId].flat())].sort();
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  return pg.transaction(async (trx) => {
    try {
      await trx.raw(`set local lock_timeout = '${LOCK_WAIT}'`);
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.variant_price'), hashtext(id))
           from unnest(?::text[]) as t(id)`,
        [ids],
      );
    } catch {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Another save of these prices is still running. Try again in a moment.",
      );
    }
    return fn();
  });
}
