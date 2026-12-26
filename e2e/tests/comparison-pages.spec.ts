import { expect, test } from "@playwright/test";
import { comparisons, settings } from "../mock/fixtures.ts";
import { axeViolations } from "./helpers.ts";

// "X vs Y" comparison pages (issue 194) on the mock Store API (E2E_MOCK=1): the canonical path
// shows the page with its byline, short answer, both products and the spec table; the reverse
// order is a 301 to it; BreadcrumbList and Article JSON-LD; indexable and in the sitemap only
// when staff wrote it and both products are indexable; EN and বাংলা. Desktop and mobile
// (playwright projects). F-49/T49/M29: badges, "Best for", the winner of a ruled spec row, the
// staff's pros and cons, "Our verdict", the author's role; phones: stacked spec rows, no stock
// line or Add button on the cards.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const [indexable, hidden] = comparisons;

const jsonLd = (page: import("@playwright/test").Page) =>
  page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? "{}")));

test("the canonical page: byline, short answer, products, specs, JSON-LD, indexable", async ({
  page,
  isMobile,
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
  // Tablets and desktop: a table; phones (M29): one stacked row per spec.
  if (isMobile)
    await expect(page.getByTestId("vs-rows").getByText("Price", { exact: true })).toBeVisible();
  else {
    await expect(
      page.getByTestId("vs-table").getByRole("rowheader", { name: "Price" }),
    ).toBeVisible();
  }
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    new RegExp(`${indexable!.path}$`),
  );
  const ld = await jsonLd(page);
  // Home › Compare › X vs Y
  expect(ld.find((x) => x["@type"] === "BreadcrumbList")?.itemListElement).toHaveLength(3);
  expect(ld.find((x) => x["@type"] === "Article")?.author).toMatchObject({
    name: indexable!.author_name,
    jobTitle: indexable!.content!.author_role.en,
  });
  expect(await axeViolations(page)).toEqual([]);
});

test("written content (F-49): badges, best for, ruled winner, pros and cons, our verdict, author", async ({
  page,
  isMobile,
}) => {
  const c = indexable!.content!;
  await page.goto(indexable!.path);
  await expect(page.getByTestId("read-time")).toContainText("min read");
  await expect(page.getByTestId("best-performance")).toHaveText("Best performance");
  await expect(page.getByTestId("best-value")).toHaveText("Best value");
  await expect(page.getByTestId("our-verdict")).toContainText(c.our_verdict.en);
  await expect(page.getByTestId("author-role")).toContainText(c.author_role.en);
  await expect(page.getByTestId("pros-cons").first()).toContainText(c.a.pros.en[0]!);
  await expect(page.getByTestId("pros-cons").nth(1)).toContainText(c.b.cons.en[0]!);
  if (isMobile) {
    // M29: spec rows stacked, the winner as a green pill; no stock line, Add button or Best for.
    const row = page.getByTestId("vs-rows").locator("div", { hasText: "Night vision" });
    await expect(row.locator("[data-winner]")).toHaveText(/30 m/);
    await expect(page.getByRole("button", { name: /Add to cart for/i })).toHaveCount(0);
    await expect(page.getByTestId("best-for").first()).toBeHidden();
    const h1 = await page
      .getByRole("heading", { level: 1 })
      .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    expect(h1).toBe(20);
  } else {
    await expect(page.getByTestId("best-for").first()).toHaveText(c.a.best_for.en);
    await expect(page.getByText("Prices checked today")).toBeVisible();
    const table = page.getByTestId("vs-table");
    // F-49: the first header cell is blank on screen.
    await expect(table.locator("thead th").first()).toHaveText("Spec");
    await expect(table.locator("thead th").first().locator(".sr-only")).toHaveCount(1);
    const nv = table.getByRole("row", { name: /Night vision/ });
    await expect(nv.locator("td").first()).toHaveAttribute("data-winner", "true");
    await expect(nv.locator("td").nth(1)).not.toHaveAttribute("data-winner", /.*/);
    const crumbs = page.getByRole("navigation", { name: /breadcrumb/i });
    await expect(crumbs.getByRole("link", { name: "Compare" })).toBeVisible();
  }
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

test("no written content (and a product without a photo): noindex and out of the sitemap", async ({
  page,
  request,
}) => {
  await page.goto(hidden!.path);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  // Not written: no "Our verdict" card.
  await expect(page.getByTestId("our-verdict")).toHaveCount(0);
  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).toContain(indexable!.path);
  expect(sitemap).not.toContain(hidden!.path);
});

test("an author name that is an email is never shown: the shop signs the page, without a link", async ({
  page,
  request,
}) => {
  for (const [prefix, by] of [
    ["", `By ${settings.trading_name.en}`],
    ["/bn", settings.trading_name.bn],
  ] as const) {
    await page.goto(`${prefix}${hidden!.path}`);
    const byline = page.getByTestId("byline");
    await expect(byline).toContainText(by);
    await expect(byline.getByRole("link")).toHaveCount(0);
    await expect(page.locator(`a[href="${hidden!.author_url}"]`)).toHaveCount(0);
    const article = (await jsonLd(page)).find((x) => x["@type"] === "Article");
    expect(article?.author.name).toBe(settings.trading_name[prefix ? "bn" : "en"]);
    expect(article?.author).not.toHaveProperty("url");
    expect(await (await request.get(`${prefix}${hidden!.path}`)).text()).not.toContain(
      hidden!.author_name,
    );
  }
});

test("/bn: Bangla title, verdict, badges and the staff's Bangla words", async ({ page }) => {
  const c = indexable!.content!;
  await page.goto(`/bn${indexable!.path}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("বনাম");
  await expect(page.getByTestId("verdict")).toHaveText(indexable!.verdict.bn);
  await expect(page.getByTestId("best-performance")).toHaveText("সেরা পারফরম্যান্স");
  await expect(page.getByTestId("our-verdict")).toContainText(c.our_verdict.bn);
  await expect(page.getByTestId("our-verdict")).toContainText("আমাদের সিদ্ধান্ত");
  await expect(page.getByTestId("author-role")).toContainText(c.author_role.bn);
  // Bangla pros where written; English cons where not.
  await expect(page.getByTestId("pros-cons").first()).toContainText(c.a.pros.bn[0]!);
  await expect(page.getByTestId("pros-cons").first()).toContainText(c.a.cons.en[0]!);
});
