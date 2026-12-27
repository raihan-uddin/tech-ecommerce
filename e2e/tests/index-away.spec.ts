import { expect, test, type APIRequestContext } from "@playwright/test";

// The search index is away (issue 1996): category pages keep working from the Store API, and
// nobody reads "no products" or an unfiltered list as the truth. The mock index stops for every
// page of this storefront, so CI runs this file alone, after the other index specs.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.E2E_INDEX_AWAY,
  "needs E2E_BASE_URL, E2E_MOCK=1, E2E_INDEX_AWAY=1 and a storefront with the mock index",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const away = (request: APIRequestContext, state: "index" | "off") =>
  request.post(`${MOCK}/__mock/away?state=${state}`);
test.beforeAll(({ request }) => away(request, "index"));
test.afterAll(({ request }) => away(request, "off"));

for (const [lang, prefix, title, note] of [
  ["en", "", "Search is not available right now", /^Some filters are not available right now/],
  ["bn", "/bn", "সার্চ এখন কাজ করছে না", /^কিছু ফিল্টার এখন কাজ করছে না/],
] as const) {
  test(`${lang}: search shows what it can find, and never "no products"`, async ({ page }) => {
    await page.goto(`${prefix}/search?q=dahua`);
    await expect(page.getByTestId("product-grid").locator(":scope > li").first()).toBeVisible();
    const res = await page.goto(`${prefix}/search?q=zzqx-unknown`);
    expect(res!.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
    expect((await page.request.get(`/api/search/suggest?q=zzqx&locale=${lang}`)).status()).toBe(
      503,
    );
  });

  test(`${lang}: a category lists its products, and says when a filter was not used`, async ({
    page,
  }) => {
    const items = page.getByTestId("product-grid").locator(":scope > li");
    await page.goto(`${prefix}/cctv-camera/ip-camera`);
    await expect(items.first()).toBeVisible();
    await expect(page.getByText(note)).toHaveCount(0);
    for (const path of ["/cctv-camera/ip-camera", "/price-list/ip-camera"]) {
      const res = await page.goto(`${prefix}${path}?attr_lens=3.6+mm`);
      expect(res!.status(), path).toBe(200);
      await expect(page.getByText(note), path).toBeVisible();
    }
  });
}
