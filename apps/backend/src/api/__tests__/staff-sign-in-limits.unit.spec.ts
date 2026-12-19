import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resetRateLimits } from "../../lib/rate-limit";
import config, { staffEmailpassLimits, staffSessionLimits } from "../middlewares";

// Owner decision 19 Dec 2026: admin. may run without Cloudflare Access (ADMIN_ACCESS=off). The
// staff sign-in routes then carry per-IP limits whatever the answer: 5 a minute, 20 an hour.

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
    it(`${route}: 5 a minute per IP, then 429; another IP is not affected`, async () => {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push(await attempt(chain as Mw[], "203.0.113.7"));
      expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
      expect(await attempt(chain as Mw[], "203.0.113.8")).toBe(200);
    });

    it(`${route}: 20 an hour per IP, even when spread over minutes`, async () => {
      const codes = [];
      for (let i = 0; i < 21; i++) {
        codes.push(await attempt(chain as Mw[], "203.0.113.9"));
        jest.advanceTimersByTime(61_000); // a new minute window every time
      }
      expect(codes.slice(0, 20).every((c) => c === 200)).toBe(true);
      expect(codes[20]).toBe(429);
      jest.advanceTimersByTime(3600_000);
      expect(await attempt(chain as Mw[], "203.0.113.9")).toBe(200);
    });
  }
});
