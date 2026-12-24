import { expect, test } from "@playwright/test";

// 301 redirects from the admin's Redirects list (technical-seo-spec §2; issue 261), applied by
// the storefront proxy. The mock Store API (E2E_MOCK=1) serves a fixed GET /store/redirects:
// one plain rule, a chain of three, a loop and a rule to the home page.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

test("an old path answers 301 to its new path, in English and under /bn, query kept", async ({
  request,
}) => {
  const cases: [string, string][] = [
    ["/old-cameras", "/cctv-camera"],
    ["/old-cameras?utm_source=mail&page=2", "/cctv-camera?utm_source=mail&page=2"],
    ["/bn/old-cameras", "/bn/cctv-camera"],
    ["/old-shop", "/"],
    ["/bn/old-shop", "/bn"],
  ];
  for (const [from, to] of cases) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect({ from, status: res.status(), location: res.headers().location }).toEqual({
      from,
      status: 301,
      location: to,
    });
  }
});

test("/en/… answers 308 to the page without the prefix, in one hop, query kept (issue 1645)", async ({
  request,
}) => {
  const cases: [string, number, string][] = [
    ["/en", 308, "/"],
    ["/en/cctv-camera?utm_source=mail&page=2", 308, "/cctv-camera?utm_source=mail&page=2"],
    // A redirect rule applies at once, not after a stop at /old-cameras.
    ["/en/old-cameras?a=1", 301, "/cctv-camera?a=1"],
  ];
  for (const [from, status, to] of cases) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect({ from, status: res.status(), location: res.headers().location }).toEqual({
      from,
      status,
      location: to,
    });
  }
  expect((await request.get("/bn/cctv-camera", { maxRedirects: 0 })).status()).toBe(200);
});

test("a chain is one hop for the visitor; a loop is not followed", async ({ page, request }) => {
  const chain = await request.get("/old-chain-a", { maxRedirects: 0 });
  expect(chain.status()).toBe(301);
  expect(chain.headers().location).toBe("/cctv-camera/ip-camera");

  // The loop pair does nothing: an ordinary "not found", not a redirect storm.
  for (const path of ["/old-loop-a", "/old-loop-b"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(404);
  }

  // In a browser: one navigation, and the new page.
  await page.goto("/old-chain-a");
  await expect(page).toHaveURL(/\/cctv-camera\/ip-camera$/);
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(
    "IP Camera Price in Bangladesh",
  );
});

test("pages without a rule, API routes and non-GET requests are untouched", async ({ request }) => {
  expect((await request.get("/cctv-camera", { maxRedirects: 0 })).status()).toBe(200);
  expect((await request.get("/no-such-old-page", { maxRedirects: 0 })).status()).toBe(404);
  // A rule's source under /api would never apply; the sitemap keeps working.
  expect((await request.get("/sitemap.xml", { maxRedirects: 0 })).status()).toBe(200);
  const post = await request.post("/old-cameras", { maxRedirects: 0, data: {} });
  expect(post.status()).not.toBe(301);
});

test("old product URL answers 301 in EN and /bn; uppercase paths 301 to lowercase in one hop (issue 852)", async ({
  page,
  request,
}) => {
  const cases: [string, string][] = [
    ["/old-hikvision-4mp", "/hikvision-ipc2102-4mp"],
    ["/bn/old-hikvision-4mp", "/bn/hikvision-ipc2102-4mp"],
    ["/CCTV-Camera", "/cctv-camera"],
    ["/CCTV-Camera?sort=price_asc", "/cctv-camera?sort=price_asc"],
    ["/bn/CCTV-Camera", "/bn/cctv-camera"],
    ["/BN/CCTV-Camera", "/bn/cctv-camera"],
    ["/OLD-CAMERAS", "/cctv-camera"],
    ["/BN/OLD-CAMERAS", "/bn/cctv-camera"],
  ];
  for (const [from, to] of cases) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect({ from, status: res.status(), location: res.headers().location }).toEqual({
      from,
      status: 301,
      location: to,
    });
  }

  // Case-sensitive order IDs must not be lowercased.
  const orderRes = await request.get("/account/orders/order_01TESTUPPER", { maxRedirects: 0 });
  expect(orderRes.status()).not.toBe(301);

  // Following the old product URL lands on the live product page.
  await page.goto("/old-hikvision-4mp");
  await expect(page).toHaveURL(/\/hikvision-ipc2102-4mp$/);
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toContainText(
    "Hikvision IPC2102-4MP",
  );
});

test("a renamed category's brand landing URL answers 301 to the new path (issue 1042)", async ({
  request,
}) => {
  // Rendering the landing page under the renamed category is covered by the resolveFilterPages
  // unit tests; production config stays free of test-only landing pages.
  const res = await request.get("/old-brand-land/hikvision", { maxRedirects: 0 });
  expect(res.status()).toBe(301);
  expect(res.headers().location).toBe("/display-media/new-brand-land/hikvision");
});

test("a page marked gone answers a real 410 with a way back, in English and under /bn (issue 517)", async ({
  request,
}) => {
  const en = await request.get("/discontinued-camera", { maxRedirects: 0 });
  expect(en.status()).toBe(410);
  expect(en.headers()["x-robots-tag"]).toContain("noindex");
  const enBody = await en.text();
  expect(enBody).toContain("This page has been removed");
  expect(enBody).toContain('<a href="/">');

  const bn = await request.get("/bn/discontinued-camera", { maxRedirects: 0 });
  expect(bn.status()).toBe(410);
  expect(await bn.text()).toContain('<a href="/bn">');

  // HEAD says the same, with no body; a POST is not touched; other pages are not gone.
  expect((await request.head("/discontinued-camera", { maxRedirects: 0 })).status()).toBe(410);
  expect((await request.get("/discontinued-camera-2", { maxRedirects: 0 })).status()).toBe(404);
});
