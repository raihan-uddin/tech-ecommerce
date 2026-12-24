import { randomUUID } from "node:crypto";
import Redis from "ioredis";

/**
 * The products whose search document is out of date (issue 2105). Events only add ids here; the
 * gatherer (`gather.ts`) works them off beside the event queue. In Redis, like the event queue
 * itself, so a restart or a deploy loses none; without REDIS_URL (tests, local) in this process.
 *
 * An id leaves only after its part was written: `take` moves it from the waiting set to the
 * working set in one step, `done` drops it, `back` returns it. An id marked again while its part
 * is written is in the waiting set again, so the newer change is written too. `recover` returns
 * what a stopped process left in the working set. Only the holder of `lock` may take: two
 * workers overlap during a deploy.
 */
export interface DirtyProducts {
  add(ids: string[]): Promise<void>;
  /** The lock for one run, or null when another process holds it. Call the result to release. */
  lock(): Promise<(() => Promise<void>) | null>;
  recover(): Promise<void>;
  take(max: number): Promise<string[]>;
  done(ids: string[]): Promise<void>;
  back(ids: string[]): Promise<void>;
  waiting(): Promise<number>;
}

const WAITING = "search:dirty";
const WORKING = "search:dirty:working";
const LOCK = "search:dirty:lock";
/**
 * A run renews the lock with every part it takes or ends; a stopped process frees it after this
 * long. Longer than one write can take (two requests and the wait for the task).
 */
export const LOCK_MS = 300_000;

const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0`;
const RENEW = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) end return 0`;

export function redisDirtyProducts(redis: Redis, lockMs = LOCK_MS): DirtyProducts {
  let token: string | undefined;
  const renew = async () => !!token && (await redis.eval(RENEW, 1, LOCK, token, lockMs)) === 1;
  return {
    async add(ids) {
      if (ids.length) await redis.sadd(WAITING, ...ids);
    },
    async lock() {
      const mine = randomUUID();
      if ((await redis.set(LOCK, mine, "PX", lockMs, "NX")) !== "OK") return null;
      token = mine;
      return async () => {
        token = undefined;
        await redis.eval(RELEASE, 1, LOCK, mine);
      };
    },
    async recover() {
      await redis.multi().sunionstore(WAITING, WAITING, WORKING).del(WORKING).exec();
    },
    async take(max) {
      // Still the holder? A run that outlived its lock stops instead of working beside another.
      if (!(await renew())) return [];
      const ids = await redis.srandmember(WAITING, max);
      if (ids.length)
        await redis
          .multi()
          .srem(WAITING, ...ids)
          .sadd(WORKING, ...ids)
          .exec();
      return ids;
    },
    async done(ids) {
      if (ids.length) await redis.srem(WORKING, ...ids);
      await renew();
    },
    async back(ids) {
      if (ids.length)
        await redis
          .multi()
          .sadd(WAITING, ...ids)
          .srem(WORKING, ...ids)
          .exec();
      await renew();
    },
    waiting: () => redis.scard(WAITING),
  };
}

export function memoryDirtyProducts(): DirtyProducts {
  const waiting = new Set<string>();
  const working = new Set<string>();
  let locked = false;
  return {
    async add(ids) {
      for (const id of ids) waiting.add(id);
    },
    async lock() {
      if (locked) return null;
      locked = true;
      return async () => {
        locked = false;
      };
    },
    async recover() {
      for (const id of working) waiting.add(id);
      working.clear();
    },
    async take(max) {
      const ids = [...waiting].slice(0, max);
      for (const id of ids) {
        waiting.delete(id);
        working.add(id);
      }
      return ids;
    },
    async done(ids) {
      for (const id of ids) working.delete(id);
    },
    async back(ids) {
      for (const id of ids) {
        working.delete(id);
        waiting.add(id);
      }
    },
    waiting: async () => waiting.size,
  };
}

let shared: DirtyProducts | undefined;

/** The process's set: Redis when REDIS_URL is set, else memory. */
export function dirtyProducts(): DirtyProducts {
  if (shared) return shared;
  if (!process.env.REDIS_URL) return (shared = memoryDirtyProducts());
  const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
  // Errors are handled per command; an unhandled "error" event would end the process.
  redis.on("error", () => {});
  return (shared = redisDirtyProducts(redis));
}
