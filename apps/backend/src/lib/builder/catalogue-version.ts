import Redis from "ioredis";

/**
 * The stamp of the builder catalogue (issue 1582): it changes whenever something a builder part
 * is made of changes (product, attribute, price, stock, cost). Each process keeps its own
 * catalogue (`cachedCatalogue`) and compares stamps on every call. The stamp lives in Redis, so a
 * change handled by the worker (events), by another server process or by a script reaches every
 * process; without REDIS_URL (tests, local) it is this process's own counter.
 */
const KEY = "builder:catalogue:version";

let local = 0;
let redis: Redis | null | undefined;

function client(): Redis | null {
  if (redis === undefined) {
    redis = process.env.REDIS_URL
      ? new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 })
      : null;
    // Errors are handled per command; an unhandled "error" event would end the process.
    redis?.on("error", () => {});
  }
  return redis;
}

/** Something a builder part is made of changed. Never throws. */
export function catalogueChanged() {
  local += 1;
  client()
    ?.incr(KEY)
    .catch(() => {});
}

/**
 * The current stamp. With Redis unreachable it is this process's own counter: changes made
 * elsewhere are then seen when the kept catalogue reaches its greatest age.
 */
export async function catalogueVersion(): Promise<string> {
  const shared = await client()
    ?.get(KEY)
    .catch(() => null);
  return `${local}:${shared ?? ""}`;
}
