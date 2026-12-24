import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/status (issue 1872) against a small backend that answers /ready as it is told.
let answer: 200 | 302 | 404 | 503 | "never" = 200;
let asked: string[] = [];
let server: Server;
let port: number;

const listen = () =>
  new Promise<void>((done) => {
    server = createServer((req, res) => {
      asked.push(req.url!);
      if (answer === "never") return;
      res.writeHead(answer, { location: "/health" });
      res.end(JSON.stringify({ status: "x", postgres: "down", redis: "down" }));
    }).listen(port ?? 0, "127.0.0.1", done);
  });
const close = () =>
  new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  });

beforeAll(async () => {
  await listen();
  port = (server.address() as AddressInfo).port;
  vi.stubEnv("MEDUSA_BACKEND_URL", `http://127.0.0.1:${port}`);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
});

let GET: () => Promise<Response>;
beforeEach(async () => {
  answer = 200;
  asked = [];
  vi.useRealTimers();
  vi.resetModules(); // nothing kept from the test before
  ({ GET } = await import("../src/app/api/status/route.ts"));
});
const seen = async () => {
  const res = await GET();
  return [res.status, await res.text()];
};
/** Later than the kept answer lives. */
const later = () => {
  const now = Date.now() + 5_001;
  vi.useFakeTimers({ toFake: ["Date"], now });
};

describe("GET /api/status", () => {
  it("says ok when the backend is ready, and is never cached", async () => {
    const res = await GET();
    expect([res.status, await res.text()]).toEqual([200, "ok"]);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(asked).toEqual(["/ready"]);
  });

  it("says only unavailable when the backend is not ready, then ok again", async () => {
    answer = 503;
    expect(await seen()).toEqual([503, "unavailable"]);
    answer = 200;
    later();
    expect(await seen()).toEqual([200, "ok"]);
  });

  it("takes nothing but a 200 for ready", async () => {
    for (const other of [404, 302] as const) {
      answer = other;
      expect(await seen()).toEqual([503, "unavailable"]);
      later();
    }
    expect(asked).toEqual(["/ready", "/ready"]);
  });

  it("says unavailable when the backend does not run, then ok again", async () => {
    await close();
    expect(await seen()).toEqual([503, "unavailable"]);
    await listen();
    later();
    expect(await seen()).toEqual([200, "ok"]);
  });

  it("answers within five seconds when the backend never answers", async () => {
    answer = "never";
    const from = performance.now();
    expect(await seen()).toEqual([503, "unavailable"]);
    expect(performance.now() - from).toBeLessThan(5_000);
  }, 10_000);

  it("asks the backend once for many calls", async () => {
    await Promise.all(Array.from({ length: 50 }, () => GET()));
    await GET();
    expect(asked).toHaveLength(1);
    later();
    await GET();
    expect(asked).toHaveLength(2);
  });
});
