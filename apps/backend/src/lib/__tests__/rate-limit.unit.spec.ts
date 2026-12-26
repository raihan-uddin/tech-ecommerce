import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { identifierKey } from "../phonepass";
import {
  digest,
  ipKey,
  isPrivateIp,
  networkKey,
  MEMORY_MAX_KEYS,
  memoryCounterCount,
  rateLimit,
  resetRateLimits,
} from "../rate-limit";
import { accountKey } from "../staff/login-lockout";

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

describe("infra/scripts/clear-staff-lock.sh (security re-check of #1474)", () => {
  it("computes the same key digest as the limiter, for the email as the login sends it", () => {
    const script = readFileSync(
      join(__dirname, "../../../../../infra/scripts/clear-staff-lock.sh"),
      "utf8",
    );
    const js = /# DIGEST_JS_START\nDIGEST_JS='([^']+)'\n# DIGEST_JS_END/.exec(script)?.[1];
    expect(js).toBeDefined();
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "",
      STAFF_EMAIL: " Owner@Shop.example ",
    };
    if (process.env.COOKIE_SECRET) env.COOKIE_SECRET = process.env.COOKIE_SECRET;
    const out = execFileSync(process.execPath, ["-e", js!], { env, encoding: "utf8" });
    expect(out).toMatch(/^[0-9a-f]{32}$/);
    expect(out).toBe(digest(identifierKey(" Owner@Shop.example ")!));
    expect(out).toBe(accountKey(" Owner@Shop.example "));
    expect(script).toContain("staff_login_lock where account_key = '$d'");
  });
});

describe("ipKey and networkKey (security review of #1474, L1 and M2)", () => {
  it("keeps IPv4 as is and counts IPv6 by its /64, however it is written", () => {
    expect(ipKey("203.0.113.7")).toBe("203.0.113.7");
    expect(ipKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:0DB8:0001:0002:ffff:1:2:3")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:db8::9")).toBe("2001:db8:0:0::/64");
    expect(ipKey("::1")).toBe("0:0:0:0::/64");
    expect(ipKey(undefined)).toBe("-");
  });

  it("gives IPv4 networks as /24 and IPv6 as /64", () => {
    expect(networkKey("198.51.100.77")).toBe("198.51.100.0/24");
    expect(networkKey("::ffff:198.51.100.77")).toBe("198.51.100.0/24");
    expect(networkKey("2001:db8:1:2::77")).toBe("2001:db8:1:2::/64");
  });

  it("an IPv6 client rotating inside its /64 shares one per-IP counter", async () => {
    delete process.env.REDIS_URL;
    resetRateLimits();
    const limit = rateLimit({ name: "t6", windowSec: 60, perIp: 2 });
    const codes: number[] = [];
    for (let i = 1; i <= 3; i++) {
      const r = res();
      const next = jest.fn();
      await limit({ ip: `2001:db8:1:2::${i}` } as MedusaRequest, r, next);
      codes.push(next.mock.calls.length ? 200 : r.statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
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
