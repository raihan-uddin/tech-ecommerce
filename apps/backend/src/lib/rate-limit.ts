import { createHash, createHmac } from "node:crypto";
import { BlockList, isIPv4, isIPv6 } from "node:net";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import Redis from "ioredis";

/**
 * Fixed-window rate limit for public POST routes (modules-and-apis.md conventions): one counter
 * per client IP and one per identifier (e.g. the email or phone in the body), in Redis so every
 * server process shares them. Without REDIS_URL (tests, local) the counters live in memory.
 * The client IP is `req.ip`, which is correct only when Express trusts the proxy in front. An
 * IPv6 client is counted by its /64 (`ipKey`).
 */
export type RateLimit = {
  name: string;
  windowSec: number;
  perIp: number;
  /** Values from the validated body to count separately (normalised email, phone …). */
  identifiers?: (req: MedusaRequest) => (string | null | undefined)[];
  perIdentifier?: number;
  /**
   * Count the identifiers before the IP address, so that a request refused for its identifier does
   * not use up an address that others share. Default: the address first.
   */
  identifiersFirst?: boolean;
  /**
   * Count only responses with these status codes (e.g. [401] = failed logins): every request is
   * counted while it runs, and the count is given back when it ends with another status.
   * Default: every request counts.
   */
  countStatuses?: number[];
  /**
   * Not counted when the caller is on the private network (security review L2): the storefront
   * server reads the catalogue over the Docker network for every shopper (cached pages, ISR),
   * so its one address must not be limited. Public requests always come through Caddy, which
   * sets the shopper's address from Cloudflare (infra/caddy/Caddyfile), so they never look
   * private.
   */
  skipPrivateNetwork?: boolean;
  /** What the 429 says; the default names no time. */
  message?: string;
};

const PRIVATE = new BlockList();
PRIVATE.addSubnet("10.0.0.0", 8);
PRIVATE.addSubnet("172.16.0.0", 12);
PRIVATE.addSubnet("192.168.0.0", 16);
PRIVATE.addSubnet("127.0.0.0", 8);
PRIVATE.addAddress("::1", "ipv6");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

/** Loopback or private address (IPv4, IPv4-mapped IPv6 or IPv6 unique-local). */
export function isPrivateIp(ip: string | undefined): boolean {
  if (!ip) return false;
  const v4 = ip.replace(/^::ffff:/i, "");
  if (isIPv4(v4)) return PRIVATE.check(v4, "ipv4");
  return isIPv6(ip) && PRIVATE.check(ip, "ipv6");
}

/** The 8 hextets of an IPv6 address (`::` expanded), or null when it is not one. */
function ipv6Groups(ip: string): string[] | null {
  if (!isIPv6(ip)) return null;
  let addr = ip.toLowerCase().split("%")[0]!;
  // An embedded IPv4 tail (::ffff:1.2.3.4 and the like) becomes two hextets.
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(addr)?.[1];
  if (v4) {
    const [a, b, c, d] = v4.split(".").map(Number) as [number, number, number, number];
    const hi = ((a << 8) | b).toString(16);
    const lo = ((c << 8) | d).toString(16);
    addr = `${addr.slice(0, -v4.length)}${hi}:${lo}`;
  }
  const [head, tail] = addr.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const fill = tail === undefined ? [] : Array<string>(8 - h.length - t.length).fill("0");
  return [...h, ...fill, ...t].map((g) => g.replace(/^0+(?=.)/, ""));
}

/**
 * The address a per-IP counter is kept for: IPv4 as is (also when IPv4-mapped), IPv6 by its /64,
 * which one subscriber usually holds whole (one counter per address would be one per attempt).
 */
export function ipKey(ip: string | undefined): string {
  if (!ip) return "-";
  const v4 = ip.replace(/^::ffff:/i, "");
  if (isIPv4(v4)) return v4;
  const g = ipv6Groups(ip);
  return g ? `${g.slice(0, 4).join(":")}::/64` : ip;
}

/** The client's network: IPv4 /24, IPv6 /64 (security review of #1474, M2). */
export function networkKey(ip: string | undefined): string {
  const k = ipKey(ip);
  return isIPv4(k) ? `${k.split(".").slice(0, 3).join(".")}.0/24` : k;
}

let redis: Redis | null | undefined;
/**
 * True from a lost connection until Redis is back. Without it every counter waits through the
 * client's reconnect attempts before it gives up: measured with Redis down, a staff sign-in
 * (five counters) took a minute to answer.
 */
let redisLost = false;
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

/** The shared client, or null when there is no Redis to count in right now. */
function client(): Redis | null {
  if (redis === undefined) {
    redis = process.env.REDIS_URL
      ? new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false })
      : null;
    redis?.on("close", () => (redisLost = true));
    redis?.on("ready", () => (redisLost = false));
  }
  return redisLost ? null : redis;
}

/** Counts one hit on `key` and returns the count in the current window. */
export async function hit(key: string, windowSec: number): Promise<number> {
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

/** Takes back one hit on `key` (only while its window is still open). */
export async function unhit(key: string): Promise<void> {
  const r = client();
  if (r) {
    try {
      // DECR only an existing key: on an expired one it would make a counter with no expiry.
      await r.eval(
        "if redis.call('exists', KEYS[1]) == 1 then return redis.call('decr', KEYS[1]) end return 0",
        1,
        key,
      );
      return;
    } catch {
      // Redis down: fall through to this process's counters.
    }
  }
  const entry = memory.get(key);
  if (entry && entry.resetAt > Date.now() && entry.n > 0) entry.n--;
}

/** Test helper: clears the in-memory counters. */
export function resetRateLimits() {
  memory.clear();
}

let keySecret: Buffer | undefined;
/**
 * Keyed hash of an identifier, so a Redis dump cannot be matched against the small space of
 * BD mobile numbers. The key is derived from COOKIE_SECRET (required in production by
 * medusa-config.ts; "local-dev-only" there in dev and tests).
 */
export const digest = (v: string) => {
  keySecret ??= createHash("sha256")
    .update(`technova:rate-limit:${process.env.COOKIE_SECRET || "local-dev-only"}`)
    .digest();
  return createHmac("sha256", keySecret).update(v).digest("hex").slice(0, 32);
};

export function rateLimit(opts: RateLimit) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (opts.skipPrivateNetwork && isPrivateIp(req.ip)) return next();
    const keys: [string, number][] = [[`rl:${opts.name}:ip:${ipKey(req.ip)}`, opts.perIp]];
    for (const id of opts.identifiers?.(req) ?? []) {
      // Hashed, so no personal data sits in Redis keys.
      if (id) keys.push([`rl:${opts.name}:id:${digest(id)}`, opts.perIdentifier ?? opts.perIp]);
    }
    if (opts.identifiersFirst) keys.push(keys.shift()!);
    // With countStatuses every attempt is counted on the way in (atomic, so a burst of parallel
    // requests cannot slip past the limit) and given back when its answer is not counted.
    const statuses = opts.countStatuses;
    const counted: string[] = [];
    for (const [key, limit] of keys) {
      counted.push(key);
      if ((await hit(key, opts.windowSec)) > limit) {
        if (statuses) for (const k of counted) void unhit(k);
        res.setHeader("Retry-After", String(opts.windowSec));
        res.status(429).json({
          type: "too_many_requests",
          message: opts.message ?? "Too many requests. Try later.",
        });
        return;
      }
    }
    if (statuses) {
      res.on("finish", () => {
        if (!statuses.includes(res.statusCode)) for (const [key] of keys) void unhit(key);
      });
    }
    next();
  };
}
