import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  isPrivateIp,
  MEMORY_MAX_KEYS,
  memoryCounterCount,
  rateLimit,
  resetRateLimits,
} from "../rate-limit";

const res = () => {
  const r = {
    statusCode: 200,
    setHeader: jest.fn(),
    json: jest.fn(),
  } as unknown as MedusaResponse & {
    statusCode: number;
  };
  (r as unknown as { status: (n: number) => unknown }).status = (n: number) => {
    r.statusCode = n;
    return r;
  };
  return r;
};

describe("rateLimit (in-memory fallback)", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
  });

  it("refuses past the per-IP limit", async () => {
    const limit = rateLimit({ name: "t", windowSec: 60, perIp: 2 });
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) {
      const r = res();
      const next = jest.fn();
      await limit({ ip: "1.1.1.1" } as MedusaRequest, r, next);
      codes.push(next.mock.calls.length ? 200 : r.statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
  });

  it("keeps the counter map bounded under a flood of new IPs", async () => {
    const limit = rateLimit({ name: "t", windowSec: 600, perIp: 5 });
    for (let i = 0; i < MEMORY_MAX_KEYS + 500; i++) {
      await limit({ ip: `10.0.${i >> 8}.${i & 255}` } as MedusaRequest, res(), () => {});
    }
    expect(memoryCounterCount()).toBeLessThanOrEqual(MEMORY_MAX_KEYS);
  });
});

describe("rateLimit skipPrivateNetwork (security review L2)", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
  });

  it("knows private and loopback addresses, plain and IPv4-mapped", () => {
    const yes = ["10.1.2.3", "172.18.0.5", "192.168.1.9", "127.0.0.1", "::1", "::ffff:172.18.0.5"];
    for (const ip of [...yes, "fd12::1"]) expect([ip, isPrivateIp(ip)]).toEqual([ip, true]);
    const no = ["203.0.113.5", "172.32.0.1", "8.8.8.8", "::ffff:8.8.8.8", "2001:db8::1"];
    for (const ip of [...no, "", undefined, "nonsense"]) {
      expect([ip, isPrivateIp(ip)]).toEqual([ip, false]);
    }
  });

  it("never limits the storefront on the private network; limits everyone else", async () => {
    const limit = rateLimit({ name: "t", windowSec: 60, perIp: 1, skipPrivateNetwork: true });
    const passed = async (ip: string) => {
      const next = jest.fn();
      await limit({ ip } as MedusaRequest, res(), next);
      return next.mock.calls.length === 1;
    };
    for (let i = 0; i < 5; i++) expect(await passed("172.18.0.5")).toBe(true);
    expect(await passed("203.0.113.5")).toBe(true);
    expect(await passed("203.0.113.5")).toBe(false);
  });
});

describe("rateLimit countStatuses (failed logins only, #213)", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
  });

  /** One request that ends with `status`; resolves to the status the client saw. */
  async function attempt(limit: ReturnType<typeof rateLimit>, status: number) {
    const r = res();
    let finish: () => void = () => {};
    (r as unknown as { on: (e: string, f: () => void) => void }).on = (_e, f) => (finish = f);
    const next = jest.fn();
    await limit({ ip: "1.1.1.1", body: { identifier: "01712345678" } } as MedusaRequest, r, next);
    if (!next.mock.calls.length) return r.statusCode;
    r.statusCode = status;
    finish();
    await new Promise((done) => setImmediate(done));
    return status;
  }

  it("counts only the listed statuses and blocks once they pass the limit", async () => {
    const limit = rateLimit({
      name: "login",
      windowSec: 60,
      perIp: 10,
      perIdentifier: 2,
      countStatuses: [401],
      identifiers: (req) => [(req.body as { identifier: string }).identifier],
    });
    const seen: number[] = [];
    for (const s of [200, 200, 200, 401, 401, 200]) seen.push(await attempt(limit, s));
    expect(seen).toEqual([200, 200, 200, 401, 401, 429]);
  });

  it("lets no more than the limit through when attempts arrive in parallel", async () => {
    const limit = rateLimit({ name: "burst", windowSec: 60, perIp: 3, countStatuses: [401] });
    let passed = 0;
    await Promise.all(
      Array.from({ length: 20 }, () =>
        limit({ ip: "2.2.2.2" } as MedusaRequest, Object.assign(res(), { on: () => {} }), () => {
          passed++;
        }),
      ),
    );
    expect(passed).toBe(3);
  });
});
