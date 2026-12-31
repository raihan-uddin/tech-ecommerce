import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resetRateLimits } from "../../lib/rate-limit";
import config, {
  staffEmailpassLimits,
  staffFailedLoginLimits,
  staffMfaLimits,
  staffSessionLimits,
  staffResetUpdateLimit,
  staffVerificationLimit,
} from "../middlewares";
import { staffRegisterLimit } from "../../lib/staff/invite-limit";
import { staffLoginLockout } from "../../lib/staff/login-lockout";

// Owner decision 19 Dec 2026: admin. may run without Cloudflare Access (ADMIN_ACCESS=off). The
// staff sign-in routes then carry per-IP limits whatever the answer: 10 a minute, 40 an hour.

type Mw = (req: MedusaRequest, res: MedusaResponse, next: () => void) => Promise<void> | void;
type Route = { matcher: string; methods?: string[]; middlewares?: unknown[] };
const routes = (config as unknown as { routes: Route[] }).routes;
const post = (matcher: string) =>
  routes.find((r) => r.matcher === matcher && r.methods?.includes("POST"))!.middlewares!;

const res = () => {
  const r = { statusCode: 200, setHeader: jest.fn(), json: jest.fn(), on: jest.fn() };
  (r as unknown as { status: (n: number) => unknown }).status = (n: number) => {
    r.statusCode = n;
    return r;
  };
  return r as unknown as MedusaResponse & { statusCode: number };
};

/** Runs the chain like Medusa: each middleware must call next() for the next one to run. */
async function attempt(chain: Mw[], ip: string): Promise<number> {
  for (const mw of chain) {
    const r = res();
    let passed = false;
    await mw({ ip, body: {}, validatedBody: {} } as unknown as MedusaRequest, r, () => {
      passed = true;
    });
    if (!passed) return r.statusCode;
  }
  return 200;
}

describe("staff sign-in limits", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
    jest.useFakeTimers({ now: new Date("2026-12-19T10:00:00Z") });
  });
  afterEach(() => jest.useRealTimers());

  it("run first on POST /auth/user/emailpass and are the only guard on POST /auth/session", () => {
    expect(post("/auth/user/emailpass").slice(0, 2)).toEqual(staffEmailpassLimits);
    expect(post("/auth/session")).toEqual(staffSessionLimits);
  });

  it("the staff 'Forgot password' is limited per IP and per email (3 in 15 min)", async () => {
    const [limit] = post("/auth/user/emailpass/reset-password") as Mw[];
    const codes = [];
    for (let i = 0; i < 4; i++) {
      const r = res();
      let passed = false;
      const req = { ip: `198.51.100.${i}`, body: { identifier: "staff@shop.example" } };
      await limit!(req as unknown as MedusaRequest, r, () => (passed = true));
      codes.push(passed ? 200 : r.statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  for (const [route, chain] of [
    ["emailpass", staffEmailpassLimits],
    ["session", staffSessionLimits],
  ] as const) {
    it(`${route}: 10 a minute per IP, then 429; another IP is not affected`, async () => {
      const codes = [];
      for (let i = 0; i < 11; i++) codes.push(await attempt(chain as Mw[], "203.0.113.7"));
      expect(codes).toEqual([...Array<number>(10).fill(200), 429]);
      expect(await attempt(chain as Mw[], "203.0.113.8")).toBe(200);
    });

    it(`${route}: 40 an hour per IP, even when spread over minutes`, async () => {
      const codes = [];
      for (let i = 0; i < 41; i++) {
        codes.push(await attempt(chain as Mw[], "203.0.113.9"));
        jest.advanceTimersByTime(61_000); // a new minute window every time
      }
      expect(codes.slice(0, 40).every((c) => c === 200)).toBe(true);
      expect(codes[40]).toBe(429);
      jest.advanceTimersByTime(3600_000);
      expect(await attempt(chain as Mw[], "203.0.113.9")).toBe(200);
    });
  }
});

// Security review of #1474: the rest of the staff sign-in surface, and no lock-out of the owner by
// failing on purpose from other networks (M2).
describe("staff sign-in surface (review of #1474)", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
  });

  /** Status of one request through `chain` (failed logins: no "finish" event, so they count). */
  async function run(chain: Mw[], req: Record<string, unknown>): Promise<number> {
    for (const mw of chain) {
      const r = res();
      let passed = false;
      await mw({ body: {}, ...req } as unknown as MedusaRequest, r, () => {
        passed = true;
      });
      if (!passed) return r.statusCode;
    }
    return 200;
  }

  it("guards register, two-factor and verification POSTs", () => {
    expect(post("/auth/user/emailpass/register")[0]).toBe(staffRegisterLimit);
    expect(post("/auth/mfa/*")).toEqual(staffMfaLimits);
    expect(post("/auth/verification/*")).toEqual([staffVerificationLimit]);
    expect(post("/auth/user/emailpass").slice(2, 3)).toEqual(staffFailedLoginLimits);
  });

  it("pins core's two-factor challenge: 5 minutes, void after 5 wrong codes", () => {
    const medusaConfig = readFileSync(join(__dirname, "../../../medusa-config.ts"), "utf8");
    expect(medusaConfig).toMatch(/challenge_ttl_seconds: 300,\s*challenge_max_attempts: 5,/);
    // Removing one's own setup needs a code too (issue 289).
    expect(medusaConfig).toMatch(/disable_policy: "challenge"/);
  });

  it("two-factor: 5 a minute per IP", async () => {
    const codes = [];
    for (let i = 0; i < 6; i++)
      codes.push(await run(staffMfaLimits as Mw[], { ip: "203.0.113.7" }));
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("register: 5 an hour per IP; an IPv6 client counts by its /64", async () => {
    const codes = [];
    for (let i = 1; i <= 6; i++) {
      codes.push(await run([staffRegisterLimit] as Mw[], { ip: `2001:db8:1:2::${i}` }));
    }
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    expect(await run([staffRegisterLimit] as Mw[], { ip: "2001:db8:1:3::1" })).toBe(200);
  });

  it("verification: 10 per IP in 15 minutes", async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) {
      codes.push(await run([staffVerificationLimit] as Mw[], { ip: "203.0.113.7" }));
    }
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  // The lock per account and network, and per account over all networks, is the lockout of
  // issue 288 (lib/staff/login-lockout.ts; integration-tests/http/staff-login.spec.ts).
  it("failed logins: 10 per IP in 15 minutes whatever the email; the lockout runs last", async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) {
      const body = { email: `staff${i}@shop.example` };
      codes.push(await run(staffFailedLoginLimits as Mw[], { ip: "198.51.100.7", body }));
    }
    expect(codes).toEqual([...Array<number>(10).fill(200), 429]);
    expect(post("/auth/user/emailpass").at(-1)).toBe(staffLoginLockout);
  });

  it("a new staff password passes the password rules before core sees it", () => {
    expect(post("/auth/user/emailpass/register")).toHaveLength(2);
    expect(post("/auth/user/emailpass/update")[0]).toBe(staffResetUpdateLimit);
    expect(post("/auth/user/emailpass/update")).toHaveLength(2);
  });
});
