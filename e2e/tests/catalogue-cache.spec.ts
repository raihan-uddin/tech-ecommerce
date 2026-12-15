import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

// Catalogue pages are cached (ISR + s-maxage for Cloudflare), never per visitor (issue 1274,
// ADR 0006). A URL with a query string the page reads is rendered per request instead
// (lib/query-route.ts). Needs the production build (`next start`): `next dev` caches nothing.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const CACHED = [
  "/cctv-camera",
  "/bn/cctv-camera",
  "/hikvision-ipc2102-4mp",
  "/brands",
  "/brand/dahua",
  "/price-list/cctv-camera",
  "/stores",
  "/stores/dhaka",
];

async function twice(request: APIRequestContext, path: string, cookie?: string) {
  const headers = cookie ? { cookie } : undefined;
  await request.get(path, { headers });
  return request.get(path, { headers });
}

test.describe("cache headers", () => {
  test.skip(({ isMobile }) => isMobile, "headers only: one pass");

  for (const path of CACHED) {
    test(`${path} is cached`, async ({ request }) => {
      const res = await twice(request, path);
      expect(res.status()).toBe(200);
      const cacheControl = res.headers()["cache-control"] ?? "";
      expect(cacheControl).toMatch(/s-maxage=\d+/);
      expect(cacheControl).not.toMatch(/no-store|private/);
      expect(res.headers()["x-nextjs-cache"]).toBe("HIT");
    });
  }

  test("ad tags keep the cached page; a query the page reads is rendered per request", async ({
    request,
  }) => {
    const tagged = await twice(request, "/cctv-camera?utm_source=fb&fbclid=x");
    expect(tagged.headers()["x-nextjs-cache"]).toBe("HIT");
    for (const path of [
      "/cctv-camera?sort=price_asc",
      "/brand/dahua?page=1",
      "/brands?q=da",
      "/price-list/cctv-camera?brand=dahua",
    ]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["cache-control"], path).toMatch(/no-store/);
    }
    // The sort is applied: the per-request page shows the cheapest first.
    const sorted = await request.get("/cctv-camera?sort=price_asc");
    expect(await sorted.text()).toMatch(/<option[^>]*value="price_asc"[^>]*selected/);
  });

  test("the internal per-request routes cannot be requested directly", async ({ request }) => {
    for (const path of ["/_q/cctv-camera", "/bn/_q/brands", "/en/_q/brand/dahua?page=2"]) {
      expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
    }
  });

  test("a signed-in visitor with a cart gets the same cached HTML as a guest", async ({
    request,
  }) => {
    for (const path of ["/cctv-camera", "/hikvision-ipc2102-4mp"]) {
      const guest = await twice(request, path);
      const member = await request.get(path, {
        headers: { cookie: "tn_auth=some-session; tn_cart=cart_123; tn_consent=granted" },
      });
      expect(member.headers()["x-nextjs-cache"], path).toBe("HIT");
      expect(await member.text(), path).toBe(await guest.text());
    }
  });
});

// The backend's revalidate call (ADR 0006) refreshes a cached product page at once.
test.describe("on-demand revalidation", () => {
  const SECRET = process.env.REVALIDATE_SECRET;
  test.skip(({ isMobile }) => isMobile || !SECRET, "needs REVALIDATE_SECRET; one pass");

  const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
  // No other spec uses this product, so its stock override is safe to change here.
  const [ID, HANDLE] = ["prod_33", "ezviz-nvr4133-8p"];
  // The panel heading as an element (the words alone are also in the page's message bundle).
  const OUT = ">Out of stock right now<";

  // Only this product's tag: dropping `listing` would re-render pages other specs are reading.
  async function revalidate(request: APIRequestContext) {
    const body = JSON.stringify({ tags: [`product:${HANDLE}`] });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await request.post("/api/revalidate", {
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature":
          "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
      },
      data: body,
    });
    expect(res.status()).toBe(200);
  }

  test("a stock change shows after the revalidate call, not before", async ({ request }) => {
    const path = `/${HANDLE}`;
    try {
      const before = await twice(request, path);
      expect(before.headers()["x-nextjs-cache"]).toBe("HIT");
      expect(await before.text()).not.toContain(OUT);

      await request.post(`${MOCK}/__mock/stock?product=${ID}&state=out`);
      const cached = await request.get(path);
      expect(cached.headers()["x-nextjs-cache"]).toBe("HIT");
      expect(await cached.text()).not.toContain(OUT);

      await revalidate(request);
      await expect(async () => {
        expect(await (await request.get(path)).text()).toContain(OUT);
      }).toPass({ timeout: 10_000 });
    } finally {
      await request.post(`${MOCK}/__mock/stock?product=${ID}`);
      await revalidate(request);
    }
  });
});
