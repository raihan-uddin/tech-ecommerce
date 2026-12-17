import { expect, test } from "@playwright/test";

// Blog routes (issue 519). With the CMS off, shoppers see no guides: the routes 404,
// the footer has no blog link, and the sitemaps do not mention /guides.
// Sample posts are a separate run (E2E_CMS_FIXTURES=1 and E2E_MOCK=1).

test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");

const fixtures = process.env.E2E_CMS_FIXTURES === "1" && process.env.E2E_MOCK === "1";

test.describe("guides with the CMS off", () => {
  test.skip(fixtures, "sample posts are on");

  test("blog routes 404 and nothing links to them", async ({ page }) => {
    for (const path of ["/guides", "/bn/guides", "/guides/best-2mp-cameras", "/author/staff"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
    await page.goto("/");
    await expect(page.locator("#home-guides")).toHaveCount(0);
    await expect(page.locator("a[href='/guides']")).toHaveCount(0);
    await page.goto("/bn");
    await expect(page.locator("#home-guides")).toHaveCount(0);
    await expect(page.locator("a[href='/bn/guides']")).toHaveCount(0);
    for (const file of ["/sitemaps/pages.xml", "/sitemaps/bn.xml"]) {
      const response = await page.request.get(file);
      expect(response.status(), file).toBe(200);
      expect(await response.text(), file).not.toContain("/guides");
    }
  });
});

test.describe("guides with sample posts", () => {
  test.skip(!fixtures, "needs E2E_CMS_FIXTURES=1 and E2E_MOCK=1");

  test("lists articles in English and Bangla", async ({ page }) => {
    await page.goto("/");
    const guides = page.locator("#home-guides");
    const about = page.locator("#home-about");
    await expect(guides.getByRole("heading", { name: "Blog & buying guides" })).toBeVisible();
    await expect(
      guides.getByRole("link", { name: "Best 2MP cameras for a small shop" }),
    ).toBeVisible();
    expect((await guides.boundingBox())!.y).toBeLessThan((await about.boundingBox())!.y);

    await page.goto("/bn");
    const bnGuides = page.locator("#home-guides");
    await expect(bnGuides.getByRole("heading", { name: "ব্লগ ও কেনার গাইড" })).toBeVisible();
    await expect(
      bnGuides.getByRole("link", { name: "ছোট দোকানের জন্য সেরা 2MP ক্যামেরা" }),
    ).toBeVisible();
    await expect(bnGuides.getByRole("link", { name: "Night vision, in plain words" })).toHaveCount(
      0,
    );

    await page.goto("/guides");
    await expect(
      page.getByRole("heading", { level: 1, name: "Blog & buying guides" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Best 2MP cameras for a small shop" }),
    ).toBeVisible();
    await page.goto("/guides/page/2");
    await expect(page.getByRole("link", { name: "Night vision, in plain words" })).toBeVisible();
    await page.goto("/bn/guides");
    await expect(page.getByRole("heading", { level: 1, name: "ব্লগ ও কেনার গাইড" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Night vision, in plain words" })).toHaveCount(0);
    await expect(page.getByRole("contentinfo").locator("a[href='/bn/guides']")).toBeVisible();

    await page.goto("/guides/best-2mp-cameras");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(
      page.getByRole("heading", { level: 1, name: "Best 2MP cameras for a small shop" }),
    ).toBeVisible();
    const toc = page.getByRole("link", { name: "What to check" });
    await toc.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#what-to-check$/);
    await expect(page.locator("h2#what-to-check")).toBeVisible();
    expect(await page.content()).toContain('"@type":"BlogPosting"');
    await expect(page.getByRole("link", { name: /Dahua IPC2100-2MP/ })).toBeVisible();
    await expect(page.getByText("Is 2 megapixel enough?")).toBeVisible();

    await page.goto("/author/staff");
    await expect(page.getByRole("heading", { level: 1, name: "Staff Writer" })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Best 2MP cameras for a small shop" }),
    ).toBeVisible();
    expect(await page.content()).toContain('"@type":"Person"');
    await page.goto("/bn/author/staff");
    await expect(page.getByRole("link", { name: "Night vision, in plain words" })).toHaveCount(0);
    await expect(page.locator("meta[name='robots'][content*='noindex']")).toHaveCount(0);
    const bangla = await page.goto("/bn/guides/night-vision");
    expect(bangla?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("এই ভাষায়");
    await expect(page.locator("meta[name='robots']")).toHaveAttribute("content", /noindex/);
  });
});
