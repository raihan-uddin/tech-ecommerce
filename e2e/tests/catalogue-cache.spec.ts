import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

// Catalogue pages are cached and never per visitor (issue 1274, ADR 0006; lib/query-route.ts).
// Product, All Brands and showroom pages are ISR (`x-nextjs-cache`, s-maxage). Listings
// (category, brand page, price list) read their query, so they are rendered per request, but
// their clean URL may be kept at the edge (s-maxage). A query the page reads is never cached.
// Needs the production build (`next start`): `next dev` caches nothing.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const ISR = [
  "/hikvision-ipc2102-4mp",
  "/bn/hikvision-ipc2102-4mp",
  "/brands",
  "/stores",
  "/stores/dhaka",
];
const EDGE = [
  "/cctv-camera",
  "/bn/cctv-camera",
  "/cctv-camera/ip-camera",
  "/brand/dahua",
  "/price-list/cctv-camera",
];
const PER_REQUEST = [
  "/cctv-camera?sort=price_asc",
  "/brand/dahua?page=1",
  "/brands?q=da",
  "/price-list/cctv-camera?brand=dahua",
  "/hikvision-ipc2102-4mp?page=1",
];
const MEMBER = { cookie: "tn_auth=some-session; tn_cart=cart_123; tn_consent=granted" };

async function twice(request: APIRequestContext, path: string) {
  await request.get(path);
  return request.get(path);
}

const shared = (cacheControl = "") =>
  /s-maxage=\d+/.test(cacheControl) && !/no-store|private/.test(cacheControl);

test.describe("cache headers", () => {
  test.skip(({ isMobile }) => isMobile, "headers only: one pass");

  for (const path of ISR) {
    test(`${path} is cached (ISR)`, async ({ request }) => {
      const res = await twice(request, path);
      expect(res.status()).toBe(200);
      expect(shared(res.headers()["cache-control"]), res.headers()["cache-control"]).toBe(true);
      expect(res.headers()["x-nextjs-cache"]).toBe("HIT");
    });
  }

  for (const path of EDGE) {
    test(`${path} may be kept at the edge`, async ({ request }) => {
      const res = await request.get(path);
      expect(res.status()).toBe(200);
      expect(shared(res.headers()["cache-control"]), res.headers()["cache-control"]).toBe(true);
    });
  }

  test("ad tags keep the cached page; a query the page reads is never cached", async ({
    request,
  }) => {
    const tagged = await twice(request, "/hikvision-ipc2102-4mp?utm_source=fb&fbclid=x");
    expect(tagged.headers()["x-nextjs-cache"]).toBe("HIT");
    expect(
      shared((await request.get("/cctv-camera?utm_source=fb")).headers()["cache-control"]),
    ).toBe(true);
    for (const path of PER_REQUEST) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["cache-control"], path).toMatch(/no-store/);
    }
    // The sort is applied: the per-request page shows the cheapest first.
    const sorted = await request.get("/cctv-camera?sort=price_asc");
    expect(await sorted.text()).toMatch(/<option[^>]*value="price_asc"[^>]*selected/);
  });

  test("the internal twin routes cannot be requested directly", async ({ request }) => {
    for (const path of ["/_p/hikvision-ipc2102-4mp", "/bn/_q/brands", "/en/_q/brands?q=da"]) {
      expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
    }
  });

  test("a signed-in visitor with a cart gets the same HTML as a guest", async ({ request }) => {
    const product = "/hikvision-ipc2102-4mp";
    const guest = await twice(request, product);
    const member = await request.get(product, { headers: MEMBER });
    expect(member.headers()["x-nextjs-cache"]).toBe("HIT");
    expect(await member.text()).toBe(await guest.text());
    // A listing is rendered per request: the cookies must not change what the edge may keep.
    const listing = "/cctv-camera";
    const [a, b] = await Promise.all([
      request.get(listing),
      request.get(listing, { headers: MEMBER }),
    ]);
    expect(b.headers()["cache-control"]).toBe(a.headers()["cache-control"]);
    expect(await b.text()).toBe(await a.text());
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
      // In stock and cached (a retry may first see the copy a failed attempt left, being rebuilt).
      await expect(async () => {
        const before = await request.get(path);
        expect(before.headers()["x-nextjs-cache"]).toBe("HIT");
        expect(await before.text()).not.toContain(OUT);
      }).toPass({ timeout: 20_000 });

      await request.post(`${MOCK}/__mock/stock?product=${ID}&state=out`);
      const cached = await request.get(path);
      expect(cached.headers()["x-nextjs-cache"]).toBe("HIT");
      expect(await cached.text()).not.toContain(OUT);

      await revalidate(request);
      await expect(async () => {
        expect(await (await request.get(path)).text()).toContain(OUT);
      }).toPass({ timeout: 20_000 });
    } finally {
      await request.post(`${MOCK}/__mock/stock?product=${ID}`);
      await revalidate(request);
    }
  });
});
