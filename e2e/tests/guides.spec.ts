import { expect, test } from "@playwright/test";

// Blog routes (issue 519). With the CMS off, shoppers see no guides: the routes 404,
// the footer and home have no blog link, and the sitemaps do not mention /guides.
// Pages with posts are covered by the unit tests (test/cms-*.test.ts) with sample data.

test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");

test.describe("guides with the CMS off", () => {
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
