import { expect, test } from "@playwright/test";

// The uptime check's public address (issue 1872, runbooks/monitoring.md): `ok` or `unavailable`,
// never cached. The mock backend's /ready is switched with /__mock/ready.
const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
test.skip(!process.env.E2E_MOCK, "needs the mock backend (E2E_MOCK=1)");
test.skip(({ isMobile }) => isMobile, "no page: one pass");

test.afterEach(({ request }) => request.post(`${MOCK}/__mock/ready?state=up`));

test("/api/status follows the backend's readiness and is never cached", async ({ request }) => {
  const seen = async (method: "get" | "head" = "get") => {
    const res = await request[method]("/api/status");
    expect(res.headers()["cache-control"]).toMatch(/no-store/);
    expect(res.headers()["cache-control"]).not.toMatch(/public|s-maxage/);
    return `${res.status()} ${await res.text()}`.trim();
  };
  // One answer is kept for five seconds.
  const soon = { timeout: 8_000, intervals: [500] };
  await expect.poll(() => seen(), soon).toBe("200 ok");
  expect(await seen("head")).toBe("200"); // what many uptime services send
  await request.post(`${MOCK}/__mock/ready?state=down`);
  await expect.poll(() => seen(), soon).toBe("503 unavailable");
  expect(await seen("head")).toBe("503");
  await request.post(`${MOCK}/__mock/ready?state=up`);
  await expect.poll(() => seen(), soon).toBe("200 ok");
});
