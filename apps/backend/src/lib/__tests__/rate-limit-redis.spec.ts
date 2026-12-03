import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import Redis from "ioredis";
import { rateLimit } from "../rate-limit";

/**
 * The Redis side of rateLimit's countStatuses (#213): count on entry, give back on an
 * uncounted answer, and never create a counter when giving back after the window ended.
 * Needs a real Redis (CI's service container; locally: REDIS_URL=redis://localhost:6379).
 */
const url = process.env.TEST_REDIS_URL;
const maybe = url ? describe : describe.skip;

maybe("rateLimit countStatuses on Redis", () => {
  const dbUrl = (() => {
    const u = new URL(url ?? "redis://localhost:6379");
    u.pathname = "/15"; // a database nothing else uses
    return u.toString();
  })();
  let redis: Redis;

  beforeAll(() => {
    // Read on the limiter's first use (this file has its own module registry).
    process.env.REDIS_URL = dbUrl;
    redis = new Redis(dbUrl);
  });

  afterAll(async () => {
    delete process.env.REDIS_URL;
    await redis.flushdb();
    redis.disconnect();
  });

  beforeEach(() => redis.flushdb());

  /** A request through the limiter; returns `finish(status)` when it got through, or 429. */
  async function start(limit: ReturnType<typeof rateLimit>, ip: string) {
    const res = {
      statusCode: 200,
      setHeader: () => {},
      json: () => {},
      listeners: [] as (() => void)[],
      on(_e: string, f: () => void) {
        this.listeners.push(f);
      },
      status(n: number) {
        this.statusCode = n;
        return this;
      },
    };
    let passed = false;
    await limit({ ip } as MedusaRequest, res as unknown as MedusaResponse, () => {
      passed = true;
    });
    if (!passed) return res.statusCode;
    return async (status: number) => {
      res.statusCode = status;
      res.listeners.forEach((f) => f());
      await new Promise((r) => setTimeout(r, 50)); // the release is not awaited
    };
  }

  it("counts while running, gives back an uncounted answer, keeps a counted one", async () => {
    const limit = rateLimit({ name: "redis-t", windowSec: 60, perIp: 2, countStatuses: [401] });
    const key = "rl:redis-t:ip:3.3.3.3";

    const ok = await start(limit, "3.3.3.3");
    expect(await redis.get(key)).toBe("1");
    await (ok as (s: number) => Promise<void>)(200);
    expect(await redis.get(key)).toBe("0");
    expect(await redis.ttl(key)).toBeGreaterThan(0);

    const fail = await start(limit, "3.3.3.3");
    await (fail as (s: number) => Promise<void>)(401);
    expect(await redis.get(key)).toBe("1");
  });

  it("does not create a counter with no expiry when the window ended mid-request", async () => {
    const limit = rateLimit({ name: "redis-t", windowSec: 60, perIp: 2, countStatuses: [401] });
    const key = "rl:redis-t:ip:4.4.4.4";
    const finish = await start(limit, "4.4.4.4");
    await redis.del(key); // the window expires while the request runs
    await (finish as (s: number) => Promise<void>)(200);
    expect(await redis.exists(key)).toBe(0);
  });

  it("refuses past the limit and gives the refused attempt back", async () => {
    const limit = rateLimit({ name: "redis-t", windowSec: 60, perIp: 1, countStatuses: [401] });
    const key = "rl:redis-t:ip:5.5.5.5";
    const first = await start(limit, "5.5.5.5");
    expect(typeof first).toBe("function");
    expect(await start(limit, "5.5.5.5")).toBe(429);
    await new Promise((r) => setTimeout(r, 50));
    expect(await redis.get(key)).toBe("1");
  });
});
