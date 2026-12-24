import type { ILockingProvider } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import RedisLocking from "@medusajs/medusa/locking-redis";
import { checkRedis } from "../../lib/redis-check";
import { afterRedisIfLost, shopperRequest, timeLeft } from "../../lib/redis-outage";

type Base = new (...args: unknown[]) => ILockingProvider;
const [RedisLockingProvider] = (RedisLocking as unknown as { services: [Base] }).services;

const listOf = (keys: string | string[]) => (Array.isArray(keys) ? keys : [keys]);
const gaveUp = () =>
  new MedusaError(MedusaError.Types.CONFLICT, "The shopper was already told to try again.");

/**
 * Medusa's Redis locks, with these rules for a shopper's cart or checkout request (issue 1797,
 * src/lib/redis-outage.ts). Every other caller gets Medusa's behaviour unchanged.
 * - Once the shopper was told to try again, the request can take no lock any more. The cart
 *   workflows change nothing without the cart's lock, so nothing happens behind their back.
 * - The lock has the request's own id, not Medusa's shared "*": when the answer to a lock request
 *   is lost with the connection, asking again finds the lock is ours, and a late release cannot
 *   free a lock that somebody else has taken since.
 */
export default class ShopperRedisLockingProvider extends RedisLockingProvider {
  static identifier = "locking-redis";

  override async acquire(
    keys: string | string[],
    args?: Parameters<ILockingProvider["acquire"]>[1],
  ): Promise<void> {
    const shopper = shopperRequest();
    if (!shopper) return super.acquire(keys, args);
    if (shopper.gaveUp) throw gaveUp();
    const own = { ...args, ownerId: args?.ownerId ?? shopper.id };
    shopper.waiting++;
    try {
      await super.acquire(keys, own);
    } finally {
      shopper.waiting--;
    }
    if (shopper.gaveUp) {
      await super.release(keys, own);
      throw gaveUp();
    }
    shopper.locked = true;
    for (const key of listOf(keys)) shopper.holding.add(key);
  }

  override async release(
    keys: string | string[],
    args?: Parameters<ILockingProvider["release"]>[1],
  ): Promise<boolean> {
    const shopper = shopperRequest();
    if (!shopper) return super.release(keys, args);
    const own = { ...args, ownerId: args?.ownerId ?? shopper.id };
    for (const key of listOf(keys)) shopper.holding.delete(key);
    return (await afterRedisIfLost(() => super.release(keys, own))) ?? true;
  }

  override async execute<T>(
    keys: string | string[],
    job: () => Promise<T>,
    args?: Parameters<ILockingProvider["execute"]>[2],
  ): Promise<T> {
    const shopper = shopperRequest();
    if (!shopper) return super.execute(keys, job, args);
    if (shopper.gaveUp) throw gaveUp();
    // Undoing what this request did under the same lock (giving reserved stock back after a
    // failed payment) must not fail because Redis went away in between. While Redis is down nobody
    // can take the lock, so it runs without. Once Redis is back others can, so it takes the lock
    // like everybody else, and waits for it as long as Medusa does.
    const known = listOf(keys).every((key) => shopper.executed.has(key));
    if (shopper.lost && known) {
      return (await checkRedis()) === "down" ? job() : super.execute(keys, job, args);
    }
    const result = await super.execute(
      keys,
      job,
      shopper.lost ? { ...args, timeout: timeLeft(shopper) } : args,
    );
    for (const key of listOf(keys)) shopper.executed.add(key);
    return result;
  }
}
