import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resetRateLimits } from "../../lib/rate-limit";
import config from "../middlewares";

// Review of #1675: GET /admin/home-banners/image-size makes one outbound HEAD request per call,
// so it is limited per IP: 120 a minute.

type Mw = (req: MedusaRequest, res: MedusaResponse, next: () => void) => Promise<void> | void;
type Route = { matcher: string; methods?: string[]; middlewares?: unknown[] };
const routes = (config as unknown as { routes: Route[] }).routes;

const res = () => {
  const r = { statusCode: 200, setHeader: jest.fn(), json: jest.fn(), on: jest.fn() };
  (r as unknown as { status: (n: number) => unknown }).status = (n: number) => {
    r.statusCode = n;
    return r;
  };
  return r as unknown as MedusaResponse & { statusCode: number };
};

async function attempt(chain: Mw[], ip: string): Promise<number> {
  for (const mw of chain) {
    const r = res();
    let passed = false;
    await mw({ ip, query: {} } as unknown as MedusaRequest, r, () => {
      passed = true;
    });
    if (!passed) return r.statusCode;
  }
  return 200;
}

describe("GET /admin/home-banners/image-size limit", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
    jest.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  });
  afterEach(() => jest.useRealTimers());

  it("120 a minute per IP, then 429; another IP is not affected; open again a minute later", async () => {
    const route = routes.find(
      (r) => r.matcher === "/admin/home-banners/image-size" && r.methods?.includes("GET"),
    );
    const chain = (route?.middlewares ?? []) as Mw[];
    expect(chain).toHaveLength(1);

    const codes = [];
    for (let i = 0; i < 121; i++) codes.push(await attempt(chain, "203.0.113.7"));
    expect(codes).toEqual([...Array<number>(120).fill(200), 429]);
    expect(await attempt(chain, "203.0.113.8")).toBe(200);

    jest.advanceTimersByTime(61_000);
    expect(await attempt(chain, "203.0.113.7")).toBe(200);
  });
});
