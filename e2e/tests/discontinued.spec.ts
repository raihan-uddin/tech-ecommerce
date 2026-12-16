import { expect, test } from "@playwright/test";

// Discontinued products, successor links, 301/308 redirects and in-stock filter (issue 179).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const DISCONTINUED_HANDLE = "imou-ipc2124-2mp";
const DISCONTINUED_TITLE = "Imou IPC2124-2MP IP Camera";
const SUCCESSOR_HANDLE = "hikvision-ipc2102-4mp";
const SUCCESSOR_TITLE = "Hikvision IPC2102-4MP IP Camera";
// i = 38 in the mock: redirected, so the shop lists it nowhere (the 30 IP cameras stay 30).
const REDIRECTED_HANDLE = "ezviz-ipc2138-4mp";
const REDIRECTED_TITLE = "EZVIZ IPC2138-4MP IP Camera";
const REDIRECTED_SUCCESSOR_HANDLE = "hikvision-ipc2102-4mp";

test.describe("discontinued products and successor redirect (issue 179)", () => {
  test("EN: shows discontinued banner, successor link, Discontinued JSON-LD, and hides Notify me", async ({
    page,
  }) => {
    await page.goto(`/${DISCONTINUED_HANDLE}`);

    const banner = page.getByTestId("discontinued-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Brand stopped this model");
    await expect(banner).toContainText("See the newer model:");

    const successorLink = banner.getByRole("link", { name: SUCCESSOR_TITLE });
    await expect(successorLink).toHaveAttribute("href", `/${SUCCESSOR_HANDLE}`);

    // Discontinued and out of stock: Notify me stays hidden.
    await expect(page.getByRole("button", { name: /notify me/i })).toHaveCount(0);

    // JSON-LD Product Offer reports schema.org/Discontinued.
    const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
    const productLd = scripts
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .find((d) => d["@type"] === "Product");
    expect(productLd).toBeTruthy();
    expect((productLd?.offers as Record<string, unknown> | undefined)?.availability).toBe(
      "https://schema.org/Discontinued",
    );

    await successorLink.click();
    await expect(page).toHaveURL(new RegExp(`/${SUCCESSOR_HANDLE}$`));
  });

  test("BN: shows Bangla discontinued banner and /bn successor link", async ({ page }) => {
    await page.goto(`/bn/${DISCONTINUED_HANDLE}`);

    const banner = page.getByTestId("discontinued-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("প্রস্তুতকারক এই মডেলটি বন্ধ করেছে");
    await expect(banner).toContainText("নতুন মডেলটি দেখুন:");

    const successorLink = banner.getByRole("link", { name: SUCCESSOR_TITLE });
    await expect(successorLink).toHaveAttribute("href", `/bn/${SUCCESSOR_HANDLE}`);
  });

  test("redirected product returns 308/301 to successor in both EN and /bn", async ({
    page,
    request,
  }) => {
    const enRes = await request.get(`/${REDIRECTED_HANDLE}`, { maxRedirects: 0 });
    expect([301, 308]).toContain(enRes.status());
    expect(enRes.headers()["location"]).toMatch(new RegExp(`/${REDIRECTED_SUCCESSOR_HANDLE}$`));

    const bnRes = await request.get(`/bn/${REDIRECTED_HANDLE}`, { maxRedirects: 0 });
    expect([301, 308]).toContain(bnRes.status());
    expect(bnRes.headers()["location"]).toMatch(new RegExp(`/bn/${REDIRECTED_SUCCESSOR_HANDLE}$`));

    await page.goto(`/${REDIRECTED_HANDLE}`);
    await expect(page).toHaveURL(new RegExp(`/${REDIRECTED_SUCCESSOR_HANDLE}$`));

    await page.goto(`/bn/${REDIRECTED_HANDLE}`);
    await expect(page).toHaveURL(new RegExp(`/bn/${REDIRECTED_SUCCESSOR_HANDLE}$`));
  });

  test("products sitemap excludes redirected product and keeps successor", async ({ request }) => {
    const res = await request.get("/sitemaps/products.xml");
    expect(res.status()).toBe(200);
    const xml = await res.text();
    expect(xml).not.toContain(`/${REDIRECTED_HANDLE}</loc>`);
    expect(xml).toContain(`/${REDIRECTED_SUCCESSOR_HANDLE}</loc>`);
    expect(xml).toContain(`/${DISCONTINUED_HANDLE}</loc>`);
  });

  test("in-stock filter hides discontinued products with no stock", async ({ page }) => {
    await page.goto("/cctv-camera/ip-camera?in_stock=1&limit=60");
    await expect(page.getByRole("link", { name: SUCCESSOR_TITLE }).first()).toBeVisible();
    await expect(page.getByText(DISCONTINUED_TITLE)).toHaveCount(0);
  });

  test("redirected product is absent from category listings and search", async ({ page }) => {
    await page.goto("/cctv-camera/ip-camera?limit=60");
    await expect(page.getByRole("link", { name: SUCCESSOR_TITLE }).first()).toBeVisible();
    await expect(page.getByText(REDIRECTED_TITLE)).toHaveCount(0);

    await page.goto("/search?q=IPC2138");
    await expect(page.getByText(REDIRECTED_TITLE)).toHaveCount(0);
  });
});
