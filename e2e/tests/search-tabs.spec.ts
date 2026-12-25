import { expect, test, type Page } from "@playwright/test";

// Issue 979 (T-04 198:4935): the search page's sub-category tabs and `?category=` for any
// category. Runs against both storefronts: the Store API fallback (tabs without counts) and, with
// E2E_MEILI=1, the mock search index (tabs with counts). In the mock, 8 products match "dahua":
// 6 in IP Camera (under CCTV Camera) and 2 in NVR (under Recorder).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const indexed = !!process.env.E2E_MEILI;
/** A tab's text: the name, with its count when the results come from the index. */
const label = (name: string, n: number) => (indexed ? `${name} (${n})` : name);
const titles = (page: Page) => page.getByTestId("product-grid").locator(":scope > li h2");

test("search tabs: sub-categories with results; a tab limits the results", async ({ page }) => {
  await page.goto("/search?q=dahua");
  const tabs = page.getByRole("main").getByRole("navigation", { name: "Category" });
  // Only categories with results, as sub-categories: no CCTV Camera, Recorder or Wi-Fi Camera.
  await expect(tabs.getByRole("link")).toHaveText([
    label("All", 8),
    label("IP Camera", 6),
    label("NVR", 2),
  ]);
  await expect(tabs.getByRole("link").first()).toHaveAttribute("aria-current", "true");
  await expect(titles(page)).toHaveCount(8);

  await tabs.getByRole("link", { name: label("NVR", 2), exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=dahua&category=nvr$/);
  await expect(titles(page)).toHaveCount(2);
  for (const title of await titles(page).allInnerTexts())
    expect(title).toContain("Network Video Recorder");
  // The same tabs, with the picked one marked; filtered search pages stay noindex.
  await expect(tabs.getByRole("link")).toHaveText([
    label("All", 8),
    label("IP Camera", 6),
    label("NVR", 2),
  ]);
  await expect(tabs.locator('[aria-current="true"]')).toHaveText(label("NVR", 2));
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  // Sort and page links keep the sub-category.
  await expect(page.locator('main form input[name="category"]').first()).toHaveValue("nvr");

  await tabs.getByRole("link", { name: label("All", 8), exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=dahua$/);
  await expect(titles(page)).toHaveCount(8);
});

test("search category: a parent includes the categories below it; an unknown one is ignored", async ({
  page,
}) => {
  // A top-level category (the header's select) is not a tab of its own, so it gets one.
  await page.goto("/search?q=dahua&category=cctv-camera");
  const tabs = page.getByRole("main").getByRole("navigation", { name: "Category" });
  await expect(titles(page)).toHaveCount(6);
  for (const title of await titles(page).allInnerTexts()) expect(title).toContain("IP Camera");
  await expect(tabs.getByRole("link")).toHaveText([
    label("All", 8),
    label("CCTV Camera", 6),
    label("IP Camera", 6),
    label("NVR", 2),
  ]);
  await expect(tabs.locator('[aria-current="true"]')).toHaveText(label("CCTV Camera", 6));

  // A category that does not exist means All: no error, no filter, nothing kept in the links.
  const response = await page.goto("/search?q=dahua&category=bogus");
  expect(response!.status()).toBe(200);
  await expect(titles(page)).toHaveCount(8);
  await expect(tabs.locator('[aria-current="true"]')).toHaveText(label("All", 8));
  await expect(page.locator('main form input[name="category"]')).toHaveCount(0);
});

test("search tabs on /bn", async ({ page }) => {
  await page.goto("/bn/search?q=dahua&category=nvr");
  const tabs = page.getByRole("main").getByRole("navigation", { name: "ক্যাটাগরি" });
  await expect(tabs.getByRole("link")).toHaveCount(3);
  await expect(tabs.getByRole("link").first()).toHaveText(/^সব/);
  await expect(tabs.locator('[aria-current="true"]')).toHaveText(/^NVR/);
  await expect(tabs.getByRole("link").nth(1)).toHaveAttribute(
    "href",
    "/bn/search?q=dahua&category=ip-camera",
  );
  await expect(titles(page)).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

// Owner report (13 Dec): the suggestions' left column lists the brands with results and their
// counts, linking to the results of that brand. Counts come from the index only.
test("search suggestions: brands with counts (index)", async ({ page, isMobile }) => {
  test.skip(!indexed || isMobile, "brand counts come from the index; desktop panel");
  await page.goto("/");
  const field = page.locator('form[role="search"]:visible input[name="q"]').first();
  await field.click();
  await field.pressSequentially("dahua");
  const panel = page.getByRole("listbox", { name: "Search suggestions" });
  await expect(panel.getByText("Brands", { exact: true })).toBeVisible();
  const brand = panel.getByRole("option", { name: /^Dahua\s*8$/ });
  await expect(brand).toHaveAttribute("href", "/search?q=dahua&brand=dahua");
});

// Issue 1714: a product with a Bangla name (uniview-ipc2126-4mp) is found by it and, on /bn, shown
// under it; English pages and products without one keep the English name.
test("Bangla product name: found and shown in search and suggestions on /bn", async ({
  page,
  request,
}) => {
  const name = "ইউনিভিউ IPC2126-4MP আইপি ক্যামেরা";
  const english = "Uniview IPC2126-4MP IP Camera";
  type Suggestions = { products: { title: string; lang: string }[] };
  const suggest = async (q: string, locale: string) =>
    (
      (await (
        await request.get(`/api/search/suggest?${new URLSearchParams({ q, locale })}`)
      ).json()) as Suggestions
    ).products.map((p) => [p.title, p.lang]);
  // By the English model, with or without the index.
  await page.goto("/bn/search?q=IPC2126");
  await expect(titles(page)).toHaveText([name]);
  await page.goto("/search?q=IPC2126");
  await expect(titles(page)).toHaveText([english]);
  expect(await suggest("IPC2126", "bn")).toEqual([[name, "bn"]]);
  expect(await suggest("IPC2126", "en")).toEqual([[english, "en"]]);
  // Without a Bangla name: the English one on /bn too.
  await page.goto("/bn/search?q=IPC2121");
  await expect(titles(page)).toHaveText([/^Uniview IPC2121/]);
  // By the Bangla name: the index only (the Store API searches English text).
  if (indexed) {
    await page.goto(`/bn/search?${new URLSearchParams({ q: "ইউনিভিউ" })}`);
    await expect(titles(page)).toHaveText([name]);
    expect(await suggest("ইউনিভিউ", "en")).toEqual([[english, "en"]]);
  }
});
