import { container } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/** The part of the database pool (tarn) that is watched. */
export type WatchedPool = {
  max: number;
  numUsed(): number;
  on(event: string, listener: (id: number) => void): unknown;
};
type Log = { error(message: string): void };

const TOO_LONG_MS = 5_000;
const QUIET_MS = 60_000;

/**
 * Logs an error while a request has waited more than 5 seconds for a database connection, at most
 * once a minute (infra/scripts/log-alerts.sh emails it). Returns the check, to be called every
 * second.
 */
export function watchConnectionWaits(pool: WatchedPool, log: Log) {
  /** Since when each request waits, the oldest first. */
  const waiting = new Map<number, number>();
  let loggedAt = -Infinity;
  pool.on("acquireRequest", (id) => waiting.set(id, Date.now()));
  pool.on("acquireSuccess", (id) => waiting.delete(id));
  pool.on("acquireFail", (id) => waiting.delete(id));
  return () => {
    const [oldest] = waiting.values();
    const now = Date.now();
    if (oldest === undefined || now - oldest <= TOO_LONG_MS || now - loggedAt < QUIET_MS) return;
    loggedAt = now;
    log.error(
      `[database] a request has waited more than 5 s for a connection: ${waiting.size} waiting, ${pool.numUsed()} of ${pool.max} in use`,
    );
  };
}

/** For the whole life of the process, from when Medusa has made its pool. */
export function startConnectionWatch(log: Log) {
  let check: (() => void) | undefined;
  setInterval(() => {
    if (!check && container.hasRegistration(ContainerRegistrationKeys.PG_CONNECTION)) {
      const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
        client: { pool: WatchedPool };
      };
      check = watchConnectionWaits(pg.client.pool, log);
    }
    check?.();
  }, 1_000).unref();
}
