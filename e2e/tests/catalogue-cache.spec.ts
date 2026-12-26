import { createHmac } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext } from "@playwright/test";

// Catalogue pages are cached and never per visitor (issue 1274, ADR 0006; lib/query-route.ts).
// Product, All Brands and showroom pages are ISR (`x-nextjs-cache`, s-maxage). Listings
// (category, brand page, price list) read their query, so they are rendered per request, but
// their clean URL may be kept at the edge (s-maxage=60, as products). A query the page reads is
// never cached, nor is a router (RSC) request: an `RSC: 1` call without `_rsc` gets a 307.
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

  // Issue 1098. The test and the server under test need the same EDGE_STALE_PAGES: `home,category`
  // or nothing. CI runs one client with it on and one with it off, as production is.
  test("the edge may serve an old copy of the home and category pages, only when switched on", async ({
    request,
  }) => {
    const edge = async (path: string, headers: Record<string, string> = {}) => {
      const res = await request.get(path, {
        headers: { Accept: "text/html", ...headers },
        maxRedirects: 0,
      });
      return res.headers()["cloudflare-cdn-cache-control"];
    };
    const stale = process.env.EDGE_STALE_PAGES
      ? "public, max-age=60, stale-while-revalidate=300"
      : undefined;
    for (const path of ["/", "/bn", "/cctv-camera", "/bn/cctv-camera", "/cctv-camera/ip-camera"])
      expect([path, await edge(path)]).toEqual([path, stale]);
    for (const path of [
      "/hikvision-ipc2102-4mp",
      "/brand/dahua",
      "/price-list/cctv-camera",
      "/cctv-camera?sort=price_asc",
      // Ad tags too: such a copy is one that a purge by URL never reaches.
      "/?utm_source=x",
      "/cctv-camera?utm_source=x",
      "/cctv-camera?fbclid=x",
      "/cctv-camera/made-up",
      "/made-up",
      "/en",
      "/cart",
      "/checkout",
      "/account",
      "/search?q=camera",
    ])
      expect([path, await edge(path)]).toEqual([path, undefined]);
    // A theme preview is this browser's own; the App Router's requests are not pages.
    expect(await edge("/", { cookie: "tn_theme_preview=x" })).toBeUndefined();
    expect(await edge("/", { "Sec-Fetch-Dest": "empty" })).toBeUndefined();
    expect(await edge("/", { RSC: "1", Accept: "*/*" })).toBeUndefined();
  });

  test("a router (RSC) request is never marked shareable", async ({ request }) => {
    const routerHeaders: Record<string, string>[] = [
      { RSC: "1" },
      { RSC: "1", Accept: "text/html" },
      { "Next-Router-Prefetch": "1" },
    ];
    for (const path of ["/cctv-camera", "/hikvision-ipc2102-4mp"]) {
      for (const headers of routerHeaders) {
        const res = await request.get(path, { headers, maxRedirects: 0 });
        const label = `${path} ${JSON.stringify(headers)} ${res.status()}`;
        expect(res.headers()["cache-control"] ?? "", label).not.toMatch(/public/);
      }
    }
  });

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
    for (const path of [
      "/_p/hikvision-ipc2102-4mp",
      "/%5Fp/hikvision-ipc2102-4mp",
      "/en/_p/hikvision-ipc2102-4mp",
      "/bn/%5Fp/hikvision-ipc2102-4mp",
      "/bn/_q/brands",
      "/en/_q/brands?q=da",
    ]) {
      expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
    }
    // A path that cannot be a product handle is an uncached 404 (scanners cannot fill the disk).
    const scanner = await twice(request, "/wp_admin_x");
    expect(scanner.status()).toBe(404);
    expect(scanner.headers()["x-nextjs-cache"]).toBeUndefined();
  });

  test("an unknown product-like path is a 404 that never becomes an ISR entry", async ({
    request,
  }) => {
    // Issue 1482: only known products go to the cached twin. Before, every made-up one-segment
    // path was stored as an ISR entry (`x-nextjs-cache: HIT` on the second request).
    const id = Date.now().toString(36);
    for (const path of [`/no-such-page-${id}`, `/bn/no-such-page-${id}`, "/wp-admin"]) {
      const res = await twice(request, path);
      expect(res.status(), path).toBe(404);
      expect(res.headers()["x-nextjs-cache"], path).toBeUndefined();
      // Short at the edge only, never in a browser.
      expect(res.headers()["cache-control"] ?? "", path).not.toMatch(/max-age=[1-9]|immutable/);
    }
    // A real product next to them is still cached.
    const product = await twice(request, "/hikvision-ipc2102-4mp");
    expect(product.headers()["x-nextjs-cache"]).toBe("HIT");
  });

  test("an unknown guide, author or showroom slug is a 404 that never becomes an ISR entry", async ({
    request,
  }) => {
    // Issue 1484: only published slugs go to the cached routes; any other one renders per request
    // (the `_q` twins). With the CMS off (e2e), every guide path is such a 404.
    const id = Date.now().toString(36);
    const paths = [
      `/guides/no-such-guide-${id}`,
      `/author/no-such-author-${id}`,
      `/stores/no-such-store-${id}`,
      "/guides/page/987",
      `/guides/type/made-up-${id}`,
      "/guides/type/review/page/987",
    ];
    for (const path of [...paths, ...paths.map((p) => `/bn${p}`)]) {
      const res = await twice(request, path);
      expect(res.status(), path).toBe(404);
      expect(res.headers()["x-nextjs-cache"], path).toBeUndefined();
      // Not kept at the edge nor in a browser (next.config's guide rules would send s-maxage=600).
      expect(res.headers()["cache-control"] ?? "", path).not.toMatch(
        /s-maxage=[1-9]|max-age=[1-9]|immutable/,
      );
      expect(await res.text(), path).toMatch(/<meta name="robots" content="noindex/);
    }
    // Nothing on disk, when this run can see the storefront's build (a local `next start`).
    // Next 16 keeps ISR pages under .next/server/route-cache/APP_PAGE/<build>/$/<locale>/<path>.html.
    const server = fileURLToPath(new URL("../../apps/storefront/.next/server", import.meta.url));
    if (existsSync(server)) {
      const files = readdirSync(server, { recursive: true, encoding: "utf8" });
      for (const locale of ["en", "bn"]) {
        for (const path of paths) {
          const entry = `/${locale}${path}.`;
          expect(
            files.filter((f) => `/${f}`.includes(entry)),
            entry,
          ).toEqual([]);
        }
      }
    }
    // The real showroom next to them is still cached (its slug is known after its first render).
    await expect(async () => {
      const store = await request.get("/stores/dhaka");
      expect(store.status()).toBe(200);
      expect(store.headers()["x-nextjs-cache"]).toBe("HIT");
    }).toPass({ timeout: 10_000 });
    const product = await twice(request, "/bn/hikvision-ipc2102-4mp");
    expect(product.headers()["x-nextjs-cache"]).toBe("HIT");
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
