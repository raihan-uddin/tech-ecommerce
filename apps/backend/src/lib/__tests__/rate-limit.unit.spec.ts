import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MEMORY_MAX_KEYS, memoryCounterCount, rateLimit, resetRateLimits } from "../rate-limit";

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
