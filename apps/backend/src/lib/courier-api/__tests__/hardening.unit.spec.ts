import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { rateLimit, resetRateLimits } from "../../rate-limit";
import { CourierError, courierFetch, retry } from "../provider";
import { CALLBACK_RATE_LIMITS, keptPayload } from "../webhook";

// Hardening of the shared courier code (security review of #1685). The "courier" here is a
// server on this machine; nothing outside is called.

describe("courierFetch never follows a redirect", () => {
  const seen: { url?: string; key?: string }[] = [];
  let first: Server;
  let second: Server;
  const port = (s: Server) => (s.address() as AddressInfo).port;
  const delays = retry.delaysMs;

  beforeAll(async () => {
    second = createServer((req, res) => {
      seen.push({ url: req.url, key: req.headers["api-key"] as string });
      res.setHeader("content-type", "application/json").end("{}");
    });
    first = createServer((_req, res) => {
      // Another origin (another port): where a hijacked or misconfigured courier host could point.
      res.writeHead(307, { location: `http://127.0.0.1:${port(second)}/stolen` }).end();
    });
    await Promise.all(
      [first, second].map((s) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r))),
    );
    retry.delaysMs = [0, 0];
  });
  afterAll(async () => {
    retry.delaysMs = delays;
    await Promise.all([first, second].map((s) => new Promise((r) => s.close(r))));
  });

  it.each([false, true])(
    "the key header never reaches the other host (retries: %s)",
    async (retries) => {
      const call = courierFetch(
        "Test courier",
        `http://127.0.0.1:${port(first)}/parcel`,
        { method: "POST", headers: { "Api-Key": "test-key-value-0001" }, body: {} },
        { retries },
      );
      await expect(call).rejects.toBeInstanceOf(CourierError);
      await expect(call).rejects.toThrow("Test courier did not answer.");
      expect(seen).toEqual([]);
    },
  );
});

describe("callback rate limits", () => {
  beforeEach(() => resetRateLimits());

  /** One callback through both limiters; the status it ends with (429 when held back). */
  async function callback(courier: string, ip: string, status: number): Promise<number> {
    const listeners: (() => void)[] = [];
    const res = {
      statusCode: 200,
      setHeader: () => {},
      json: () => {},
      on: (_e: string, f: () => void) => listeners.push(f),
      status(n: number) {
        this.statusCode = n;
        return this;
      },
    };
    const req = { ip, originalUrl: `/hooks/couriers/${courier}?token=x` };
    for (const limit of CALLBACK_RATE_LIMITS.map(rateLimit)) {
      let passed = false;
      await limit(req as MedusaRequest, res as unknown as MedusaResponse, () => (passed = true));
      if (!passed) return res.statusCode;
    }
    res.statusCode = status;
    listeners.forEach((f) => f());
    await new Promise((r) => setImmediate(r)); // uncounted answers are given back
    return status;
  }

  it("accepted callbacks are capped per courier and address, far above a courier's traffic", async () => {
    for (let i = 0; i < 300; i++) expect(await callback("pathao", "203.0.113.7", 202)).toBe(202);
    expect(await callback("pathao", "203.0.113.7", 202)).toBe(429);
    // Another courier from the same address, and the same courier from another, still get in.
    expect(await callback("redx", "203.0.113.7", 200)).toBe(200);
    expect(await callback("pathao", "198.51.100.9", 202)).toBe(202);
  });

  it("another spelling of a name never starts a new count", async () => {
    // Percent-encoded, the route still reads "pathao": the same count.
    for (let i = 0; i < 300; i++) {
      expect(await callback(i % 2 ? "pathao" : "%70athao", "203.0.113.7", 200)).toBe(200);
    }
    expect(await callback("pathao", "203.0.113.7", 200)).toBe(429);
    // Names the route does not know share one count.
    const unknown = ["PATHAO", "Pathao", "nobody", "%"];
    for (let i = 0; i < 299; i++) {
      expect(await callback(unknown[i % 4]!, "198.51.100.9", 200)).toBe(200);
    }
    expect(await callback("PaThAo", "198.51.100.9", 200)).toBe(200);
    expect(await callback("somebody", "198.51.100.9", 200)).toBe(429);
    expect(await callback("pathao", "198.51.100.9", 200)).toBe(200);
  });

  it("one address is capped at 600 a minute across all couriers", async () => {
    for (const courier of ["pathao", "redx"]) {
      for (let i = 0; i < 300; i++) expect(await callback(courier, "203.0.113.7", 200)).toBe(200);
    }
    // A third courier's own count is at zero; the address as a whole is not.
    expect(await callback("ecourier", "203.0.113.7", 200)).toBe(429);
    expect(await callback("ecourier", "198.51.100.9", 200)).toBe(200);
  });

  it("wrong secrets are held back long before that", async () => {
    for (let i = 0; i < 20; i++) expect(await callback("pathao", "203.0.113.7", 401)).toBe(401);
    expect(await callback("pathao", "203.0.113.7", 401)).toBe(429);
  });
});

describe("keptPayload", () => {
  it("keeps only the listed fields, plain values, long text cut", () => {
    expect(
      keptPayload(
        {
          consignment_id: "DL1",
          collected_amount: 60,
          paid: true,
          note: "x".repeat(500),
          customer_name: "Test Shopper",
          nested: { phone: "01700000000" },
          list: ["01700000000"],
        },
        ["consignment_id", "collected_amount", "paid", "note", "nested", "list", "missing"],
      ),
    ).toEqual({ consignment_id: "DL1", collected_amount: 60, paid: true, note: "x".repeat(200) });
  });
});
