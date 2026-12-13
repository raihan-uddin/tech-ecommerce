import { expect, test } from "@playwright/test";
import { comparisons } from "../mock/fixtures.ts";
import { axeViolations } from "./helpers.ts";

// "X vs Y" comparison pages (issue 194) on the mock Store API (E2E_MOCK=1): the canonical path
// shows the page with its byline, short answer, both products and the spec table; the reverse
// order is a 301 to it; BreadcrumbList and Article JSON-LD; indexable and in the sitemap only
// when both products are indexable; EN and বাংলা. Desktop and mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const [indexable, hidden] = comparisons;

const jsonLd = (page: import("@playwright/test").Page) =>
  page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? "{}")));

test("the canonical page: byline, short answer, products, specs, JSON-LD, indexable", async ({
  page,
}) => {
  await page.goto(indexable!.path);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: `${indexable!.title_a} vs ${indexable!.title_b}: which should you buy?`,
    }),
  ).toBeVisible();
  await expect(page.getByText(`By ${indexable!.author_name}`)).toHaveAttribute(
    "href",
    indexable!.author_url,
  );
  await expect(page.getByTestId("verdict")).toHaveText(indexable!.verdict.en);
  await expect(
    page.getByTestId("vs-table").getByRole("rowheader", { name: "Price" }),
  ).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    new RegExp(`${indexable!.path}$`),
  );
  const ld = await jsonLd(page);
  expect(ld.find((x) => x["@type"] === "BreadcrumbList")?.itemListElement).toHaveLength(2);
  expect(ld.find((x) => x["@type"] === "Article")?.author).toMatchObject({
    name: indexable!.author_name,
  });
  expect(await axeViolations(page)).toEqual([]);
});

test("the reverse order is a 301 to the canonical path (EN and /bn)", async ({ request }) => {
  const { product_a: a, product_b: b } = indexable!;
  for (const prefix of ["", "/bn"]) {
    const res = await request.get(`${prefix}/compare/${b}-vs-${a}`, { maxRedirects: 0 });
    expect([res.status(), new URL(res.headers().location!, "http://x").pathname]).toEqual([
      301,
      `${prefix}${indexable!.path}`,
    ]);
  }
  expect((await request.get("/compare/no-such-vs-pair")).status()).toBe(404);
});

test("a product without a photo keeps the page noindex and out of the sitemap", async ({
  page,
  request,
}) => {
  await page.goto(hidden!.path);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).toContain(indexable!.path);
  expect(sitemap).not.toContain(hidden!.path);
});

test("/bn: Bangla title and verdict", async ({ page }) => {
  await page.goto(`/bn${indexable!.path}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("বনাম");
  await expect(page.getByTestId("verdict")).toHaveText(indexable!.verdict.bn);
});
