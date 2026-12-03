import { createHash } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import Redis from "ioredis";

/**
 * Fixed-window rate limit for public POST routes (modules-and-apis.md conventions): one counter
 * per client IP and one per identifier (e.g. the email or phone in the body), in Redis so every
 * server process shares them. Without REDIS_URL (tests, local) the counters live in memory.
 * The client IP is `req.ip`, which is correct only when Express trusts the proxy in front.
 */
export type RateLimit = {
  name: string;
  windowSec: number;
  perIp: number;
  /** Values from the validated body to count separately (normalised email, phone …). */
  identifiers?: (req: MedusaRequest) => (string | null | undefined)[];
  perIdentifier?: number;
  /**
   * Count only responses with these status codes (e.g. [401] = failed logins); other requests
   * are checked against the counters but not counted. Default: every request counts.
   */
  countStatuses?: number[];
};

let redis: Redis | null | undefined;
const memory = new Map<string, { n: number; resetAt: number }>();

/** Upper bound on in-memory counters, so a flood of new IPs cannot grow the map forever. */
export const MEMORY_MAX_KEYS = 10_000;

/** Drops expired counters; if the map is still full, drops the oldest half (Map keeps order). */
function pruneMemory(now: number) {
  for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
  if (memory.size >= MEMORY_MAX_KEYS) {
    let drop = Math.ceil(memory.size / 2);
    for (const k of memory.keys()) {
      if (drop-- <= 0) break;
      memory.delete(k);
    }
  }
}

/** Test helper: how many counters are held in memory. */
export function memoryCounterCount() {
  return memory.size;
}

function client(): Redis | null {
  if (redis === undefined) {
    redis = process.env.REDIS_URL
      ? new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false })
      : null;
  }
  return redis;
}

/** Counts one hit on `key` and returns the count in the current window. */
async function hit(key: string, windowSec: number): Promise<number> {
  const r = client();
  if (r) {
    try {
      const [[, n]] = (await r.multi().incr(key).expire(key, windowSec, "NX").exec()) as [
        [Error | null, number],
      ];
      return n;
    } catch {
      // Redis down: count in this process instead of refusing customers.
    }
  }
  const now = Date.now();
  const entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    if (memory.size >= MEMORY_MAX_KEYS) pruneMemory(now);
    memory.set(key, { n: 1, resetAt: now + windowSec * 1000 });
    return 1;
  }
  return ++entry.n;
}

/** The count in the current window without adding a hit. */
async function peek(key: string): Promise<number> {
  const r = client();
  if (r) {
    try {
      return Number(await r.get(key)) || 0;
    } catch {
      // Redis down: fall through to this process's counters.
    }
  }
  const entry = memory.get(key);
  return entry && entry.resetAt > Date.now() ? entry.n : 0;
}

/** Test helper: clears the in-memory counters. */
export function resetRateLimits() {
  memory.clear();
}

const digest = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 32);

export function rateLimit(opts: RateLimit) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const keys: [string, number][] = [[`rl:${opts.name}:ip:${req.ip ?? "-"}`, opts.perIp]];
    for (const id of opts.identifiers?.(req) ?? []) {
      // Hashed, so no personal data sits in Redis keys.
      if (id) keys.push([`rl:${opts.name}:id:${digest(id)}`, opts.perIdentifier ?? opts.perIp]);
    }
    const statuses = opts.countStatuses;
    for (const [key, limit] of keys) {
      const n = statuses ? (await peek(key)) + 1 : await hit(key, opts.windowSec);
      if (n > limit) {
        res.setHeader("Retry-After", String(opts.windowSec));
        res
          .status(429)
          .json({ type: "too_many_requests", message: "Too many requests. Try later." });
        return;
      }
    }
    if (statuses) {
      res.on("finish", () => {
        if (statuses.includes(res.statusCode)) {
          for (const [key] of keys) void hit(key, opts.windowSec);
        }
      });
    }
    next();
  };
}
