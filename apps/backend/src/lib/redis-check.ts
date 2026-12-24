import Redis from "ioredis";

const TIMEOUT_MS = 2000;

export type Check = "ok" | "down" | "not_configured";

export function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
  ]);
}

// One client for every probe (re-created only if REDIS_URL changes); it reconnects on its own.
let redis: { url: string; client: Redis } | undefined;

function redisClient(url: string): Redis {
  if (redis?.url !== url) {
    redis?.client.disconnect();
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      connectTimeout: TIMEOUT_MS,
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
  try {
    await withTimeout(redisClient(url).ping());
    return "ok";
  } catch {
    return "down";
  }
}
