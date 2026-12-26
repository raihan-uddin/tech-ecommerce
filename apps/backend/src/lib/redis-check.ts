import Redis from "ioredis";

const TIMEOUT_MS = 2000;

export type Check = "ok" | "down" | "not_configured";

export function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

// One client for every probe (re-created only if REDIS_URL changes); it reconnects on its own.
let redis: { url: string; client: Redis } | undefined;

/** Fails at once while Redis is away; for probes and small notes, never for shoppers' work. */
export function redisClient(url: string): Redis {
  if (redis?.url !== url) {
    redis?.client.disconnect();
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      connectTimeout: TIMEOUT_MS,
      retryStrategy: () => 250, // seen again at once when it is back
    });
    client.on("error", () => {}); // a failed probe is reported as "down", not logged per retry
    redis = { url, client };
  }
  return redis.client;
}

/** Whether Redis answers a ping within two seconds. */
export async function checkRedis(): Promise<Check> {
  const url = process.env.REDIS_URL;
  if (!url) return "not_configured";
  const client = redisClient(url);
  try {
    await withTimeout(client.ping());
    return "ok";
  } catch (err) {
    // Connected but silent (host gone, network cut): only a new connection notices its return.
    if ((err as Error).message === "timeout") client.disconnect(true);
    return "down";
  }
}

/** Whether the database answers a query within two seconds. */
export async function checkPostgres(pg: { raw(sql: string): Promise<unknown> }): Promise<Check> {
  try {
    await withTimeout(pg.raw("select 1"));
    return "ok";
  } catch {
    return "down";
  }
}
