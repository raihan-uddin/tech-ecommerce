import { expect, test, type APIRequestContext } from "@playwright/test";

// Issue 1482: right after a deploy the storefront loads the whole-catalogue list (the mega menu,
// the proxy's known product handles) from a cold backend, which took 20 s or more live. Every
// unknown path's 404 waited for that load (live: 20-25 s, Cloudflare 522), and was stored as an
// ISR entry. Run against a production storefront whose mock answers the catalogue walk late
// (E2E_SLOW_WALK_MS, longer than the storefront's 60 s load timeout, so the list never loads):
//
//   E2E_SLOW_WALK_MS=120000 node e2e/mock/store-api.ts 9102
//   PORT=3003 MEDUSA_BACKEND_URL=http://127.0.0.1:9102 pnpm --filter @technova/storefront start
//   E2E_COLD_BASE_URL=http://127.0.0.1:3003 pnpm test:e2e cold-start
const base = process.env.E2E_COLD_BASE_URL;
test.skip(!base, "needs E2E_COLD_BASE_URL (a storefront whose catalogue list is still loading)");
test.skip(({ isMobile }) => isMobile, "headers and timings only: one pass");

/** Well above the fixed render (0.5 s locally) for a shared CI runner, far below the old 20 s. */
const BUDGET_MS = 3000;

async function timedGet(request: APIRequestContext, path: string) {
  const start = Date.now();
  const res = await request.get(`${base}${path}`, { maxRedirects: 0 });
  await res.body();
  return { res, ms: Date.now() - start };
}

test("a fresh unknown path is a fast 404 and no ISR entry while the catalogue list loads", async ({
  request,
}) => {
  const id = Date.now().toString(36);
  for (const path of [`/track-${id}`, `/order-tracking-${id}`, `/bn/track-${id}`, `/a--b-${id}`]) {
    for (const attempt of ["first", "repeat"]) {
      const { res, ms } = await timedGet(request, path);
      expect(res.status(), `${path} ${attempt}`).toBe(404);
      expect(ms, `${path} ${attempt}: ${ms} ms`).toBeLessThan(BUDGET_MS);
      expect(res.headers()["x-nextjs-cache"], `${path} ${attempt}`).toBeUndefined();
    }
  }
});

test("a real product still renders while the catalogue list loads", async ({ request }) => {
  const { res, ms } = await timedGet(request, "/hikvision-ipc2102-4mp");
  expect(res.status()).toBe(200);
  expect(ms, `${ms} ms`).toBeLessThan(BUDGET_MS);
});
