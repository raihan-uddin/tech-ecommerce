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
 *
 * A product the search server refuses while it answers for others goes to a set of its own
 * (`refuse`), with its own waiting time: one minute, doubling up to an hour with every refusal.
 * `due` returns those whose time has come to the waiting set. Marked again by a new change, it
 * is tried at once. It never holds back the others.
 */
export interface DirtyProducts {
  add(ids: string[]): Promise<void>;
  /** The lock for one run, or null when another process holds it. Call the result to release. */
  lock(): Promise<(() => Promise<void>) | null>;
  recover(): Promise<void>;
  take(max: number): Promise<string[]>;
  done(ids: string[]): Promise<void>;
  back(ids: string[]): Promise<void>;
  /** From the working set to the refused ones, to be tried again later. */
  refuse(ids: string[], now?: number): Promise<void>;
  /** Refused products whose time has come go back to the waiting set. */
  due(now?: number): Promise<void>;
  waiting(): Promise<number>;
}

/** How long a refused product waits after its nth refusal. */
export const refusedWait = (n: number) => Math.min(60_000 * 2 ** Math.max(n - 1, 0), 3_600_000);

const WAITING = "search:dirty";
const WORKING = "search:dirty:working";
const LOCK = "search:dirty:lock";
/** Refused products by the time of their next try, and how often each was refused. */
const REFUSED = "search:dirty:refused";
const REFUSALS = "search:dirty:refusals";
/**
 * The lock is short and a timer renews it while the run goes, however long one write takes: a
 * killed worker frees it after this long, and a run never outlives its lock unnoticed (a renewal
 * that fails ends the run at its next step).
 */
export const LOCK_MS = 30_000;

const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0`;
const RENEW = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) end return 0`;

export function redisDirtyProducts(redis: Redis, lockMs = LOCK_MS): DirtyProducts {
  let token: string | undefined;
  let renewing: NodeJS.Timeout | undefined;
  const renew = async () => {
    if (!token) return false;
    const mine = token;
    const held = (await redis.eval(RENEW, 1, LOCK, mine, lockMs)) === 1;
    if (!held && token === mine) token = undefined; // lost: this run takes nothing more
    return held;
  };
  return {
    async add(ids) {
      if (ids.length) await redis.sadd(WAITING, ...ids);
    },
    async lock() {
      const mine = randomUUID();
      if ((await redis.set(LOCK, mine, "PX", lockMs, "NX")) !== "OK") return null;
      token = mine;
      renewing = setInterval(() => void renew().catch(() => {}), Math.max(lockMs / 3, 10));
      renewing.unref?.();
      return async () => {
        clearInterval(renewing);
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
      if (ids.length)
        await redis
          .multi()
          .srem(WORKING, ...ids)
          .zrem(REFUSED, ...ids)
          .hdel(REFUSALS, ...ids)
          .exec();
    },
    async back(ids) {
      if (ids.length)
        await redis
          .multi()
          .sadd(WAITING, ...ids)
          .srem(WORKING, ...ids)
          .exec();
    },
    async refuse(ids, now = Date.now()) {
      for (const id of ids) {
        const n = await redis.hincrby(REFUSALS, id, 1);
        await redis
          .multi()
          .zadd(REFUSED, now + refusedWait(n), id)
          .srem(WORKING, id)
          .exec();
      }
    },
    async due(now = Date.now()) {
      const ids = await redis.zrangebyscore(REFUSED, 0, now);
      // The entry stays, pushed far ahead, until the try ends: a stop in between loses nothing.
      for (const id of ids)
        await redis
          .multi()
          .sadd(WAITING, id)
          .zadd(REFUSED, now + refusedWait(99), id)
          .exec();
    },
    waiting: () => redis.scard(WAITING),
  };
}

export function memoryDirtyProducts(): DirtyProducts {
  const waiting = new Set<string>();
  const working = new Set<string>();
  const refused = new Map<string, { at: number; n: number }>();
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
      for (const id of ids) {
        working.delete(id);
        refused.delete(id);
      }
    },
    async back(ids) {
      for (const id of ids) {
        working.delete(id);
        waiting.add(id);
      }
    },
    async refuse(ids, now = Date.now()) {
      for (const id of ids) {
        const n = (refused.get(id)?.n ?? 0) + 1;
        refused.set(id, { at: now + refusedWait(n), n });
        working.delete(id);
      }
    },
    async due(now = Date.now()) {
      for (const [id, entry] of refused) {
        if (entry.at > now) continue;
        waiting.add(id);
        entry.at = now + refusedWait(99);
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
