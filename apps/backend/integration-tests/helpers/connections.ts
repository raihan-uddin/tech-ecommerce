import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Db = {
  pool: {
    max: number;
    acquireTimeoutMillis: number;
    numUsed(): number;
    numPendingAcquires(): number;
  };
  acquireConnection(): Promise<object>;
  releaseConnection(connection: object): Promise<void>;
};
export const dbOf = (container: MedusaContainer) =>
  (container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as { client: Db }).client;

let running = false;

/**
 * Runs `fn` with this many free connections in the pool; who gets none fails after `limit` ms.
 * Calls that are made meanwhile share them.
 */
export async function withConnectionsLeft<T>(
  container: MedusaContainer,
  left: number,
  fn: () => Promise<T>,
  limit = 10_000,
): Promise<T> {
  if (running) return fn();
  running = true;
  const db = dbOf(container);
  const usual = db.pool.acquireTimeoutMillis;
  const taken: object[] = [];
  try {
    while (taken.length < db.pool.max - left) taken.push(await db.acquireConnection());
    db.pool.acquireTimeoutMillis = limit;
    return await fn();
  } finally {
    db.pool.acquireTimeoutMillis = usual;
    for (const connection of taken) await db.releaseConnection(connection);
    running = false;
  }
}
