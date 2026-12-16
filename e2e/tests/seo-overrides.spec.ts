import { expect, test } from "@playwright/test";

// Product SEO widget (issue 304) on the mock Store API (E2E_MOCK=1): mock product i = 11
// (Uniview IPC2111-4MP) has a canonical override to i = 1, is kept out of the product feeds, and
// has a GTIN and an MPN. Both clients run it (CI's e2e matrix).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const OVERRIDDEN = "/uniview-ipc2111-4mp";
const TARGET = "/uniview-ipc2101-3mp";

for (const prefix of ["", "/bn"]) {
  test(`canonical override and GTIN/MPN in the product JSON-LD${prefix ? " (/bn)" : ""}`, async ({
    page,
  }) => {
    await page.goto(prefix + OVERRIDDEN);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(new URL(canonical!).pathname).toBe(prefix + TARGET);
    // The hreflang set belongs to the canonical page, not to this one.
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);

    const product = (await page.locator('script[type="application/ld+json"]').allTextContents())
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .find((d) => d["@type"] === "Product");
    expect(product).toMatchObject({ gtin13: "4006381333931", mpn: "IPC2111-4MP-OEM" });

    // A product without an override keeps its own canonical.
    await page.goto(prefix + TARGET);
    const own = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(new URL(own!).pathname).toBe(prefix + TARGET);
  });
}

test("a product kept out of Merchant Center is in neither feed, and its sitemap entry goes with the canonical override", async ({
  request,
}) => {
  const google = await request.get("/feeds/google.xml");
  expect(google.status()).toBe(200);
  const xml = await google.text();
  expect(xml).not.toContain(`${OVERRIDDEN}</link>`);
  expect(xml).toContain("<item>");

  // The sitemap lists canonical URLs only.
  const sitemap = await (await request.get("/sitemaps/products.xml")).text();
  expect(sitemap).not.toContain(`${OVERRIDDEN}</loc>`);
  expect(sitemap).toContain(`${TARGET}</loc>`);

  const meta = await request.get("/feeds/meta.csv");
  expect(meta.status()).toBe(200);
  const csv = await meta.text();
  expect(csv).not.toContain(OVERRIDDEN);
  expect(csv.split("\n").length).toBeGreaterThan(2);
});
