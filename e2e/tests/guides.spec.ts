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
    await expect(page.locator("a[href='/guides']")).toHaveCount(0);
    await page.goto("/bn");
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
  });
});
