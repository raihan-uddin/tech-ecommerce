import { expect, test } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Compare (issue 193) on the mock Store API (E2E_MOCK=1): the list is kept in the browser, the
// page is built from `?ids=` (a shared link shows the same comparison), up to 4 products,
// differing rows highlighted, remove, clear all, print without the shop chrome, noindex.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const IN_STOCK = "/uniview-ipc2101-3mp";
const titles = (page: import("@playwright/test").Page) =>
  page.getByTestId("compare-table").locator("thead th a").allTextContents();

test("buy box Add to Compare; /compare opens the stored list; share link, remove, clear", async ({
  page,
  browser,
  isMobile,
}) => {
  await page.goto(IN_STOCK);
  const add = page.getByRole("button", { name: "Add to Compare" });
  await add.click();
  await expect(add).toHaveAttribute("aria-pressed", "true");

  // A second product (listing cards have the button from tablets up; the next test uses them).
  await page.goto("/dahua-ipc2100-2mp");
  await page.getByRole("button", { name: "Add to Compare" }).click();

  await page.goto("/compare");
  await page.waitForURL(/\/compare\?ids=/);
  expect(await titles(page)).toHaveLength(2);
  // Every robots tag (a client-side replace from /compare can leave two) says noindex.
  const robots = await page
    .locator('meta[name="robots"]')
    .evaluateAll((m) => m.map((x) => x.getAttribute("content")));
  expect(robots.length && robots.every((c) => /noindex/.test(c ?? ""))).toBeTruthy();
  expect(await axeViolations(page)).toEqual([]);

  // Rows that differ are tinted while the switch is on.
  const differs = page.locator("tbody tr[data-differs]");
  expect(await differs.count()).toBeGreaterThan(0);
  // Desktop: the toolbar's switch (T-05); phones: the checkbox above the rows (M12).
  const toggle = isMobile
    ? page.getByRole("checkbox", { name: "Show differences only" })
    : page.getByRole("switch", { name: "Highlight differences only" });
  await expect(toggle).toBeChecked();

  // The same link in another browser shows the same comparison.
  const url = page.url();
  const other = await browser.newPage();
  await other.goto(url);
  expect(await titles(other)).toEqual(await titles(page));
  await other.close();

  // Remove one, then clear all (phones, M12: no toolbar, so the last one is removed too).
  const [first, second] = await titles(page);
  await page.getByRole("button", { name: `Remove ${first} from comparison` }).click();
  await expect.poll(() => titles(page)).toHaveLength(1);
  if (isMobile) {
    await page.getByRole("button", { name: `Remove ${second} from comparison` }).click();
  } else {
    await page.getByRole("button", { name: "Clear all" }).click();
  }
  await expect(page.getByText("Nothing to compare yet")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tn_compare"))).toBeNull();
});

test("up to 4: a fifth is refused; the header counts them (desktop)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the header count and card buttons are desktop/tablet");
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const buttons = page.getByTestId("product-grid").getByTestId("compare-toggle");
  for (let i = 0; i < 4; i++) await buttons.nth(i).click();
  await expect(page.getByRole("link", { name: "Compare, 4 products" })).toBeVisible();
  await buttons.nth(4).click();
  await expect(page.getByText("You can compare up to 4 products.")).toBeVisible();
  await expect(buttons.nth(4)).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("link", { name: "Compare, 4 products" }).click();
  await page.waitForURL(/\/compare\?ids=/);
  expect(await titles(page)).toHaveLength(4);

  // Printing leaves the shop's header, footer and the toolbar out.
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("footer")).toBeHidden();
  await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Product Comparison" })).toBeVisible();
});

test("/bn/compare without products shows the empty state in বাংলা", async ({ page }) => {
  await page.goto("/bn/compare");
  await expect(page.getByRole("heading", { level: 1, name: "পণ্য তুলনা" })).toBeVisible();
  await expect(page.getByText("এখনও তুলনার কিছু নেই")).toBeVisible();
});

// Figma check 16 Dec (owner: build Figma's design). Two IP cameras: i = 1 (Uniview, low stock)
// and i = 2 (Hikvision, in stock).
const PAIR = "/compare?ids=prod_1,prod_2";

test("desktop T-05: trail with the category, outlined Share, 140 px photos, dividers, no row twice", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "T-05 is the desktop frame; phones have M12 (next test)");
  await page.goto(PAIR);
  const trail = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(trail.getByRole("link", { name: "Compare" })).toHaveAttribute("href", "/compare");
  await expect(trail.getByText("IP Camera", { exact: true })).toBeVisible();
  const share = page.getByRole("button", { name: "Share", exact: true });
  await expect(share).toBeVisible();
  await expect(share).toHaveClass(/border-line-default/);
  const photo = page.getByTestId("compare-table").locator("thead th span.aspect-101\\/85").first();
  expect(Math.round((await photo.boundingBox())!.width)).toBe(140);
  await expect(page.getByTestId("compare-table").locator("thead th").first()).toHaveClass(
    /md:border-s/,
  );
  // "3 products selected" fits on one line in the wider label column.
  const selected = page.getByText("2 products selected");
  expect((await selected.boundingBox())!.height).toBeLessThan(30);
  const labels = await page.locator("tbody th[scope=row]").allTextContents();
  expect(new Set(labels.map((l) => l.toLowerCase())).size).toBe(labels.length);
  expect(labels.map((l) => l.toLowerCase())).not.toContain("model");
  await expect(page.getByTestId("compare-table").getByText("In Stock")).toBeVisible();
});

for (const prefix of ["", "/bn"] as const) {
  const copy = prefix
    ? { title: "তুলনা (2)", differences: "শুধু পার্থক্য দেখান", back: "ফিরে যান", share: "শেয়ার" }
    : { title: "Compare (2)", differences: "Show differences only", back: "Back", share: "Share" };
  test(`phone M12${prefix ? " (/bn)" : ""}: compact header, cards, differences checkbox, stacked rows`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "M12 is the phone frame");
    await page.goto(prefix + PAIR);
    await expect(page.getByRole("heading", { level: 1, name: copy.title })).toBeVisible();
    await expect(page.getByRole("button", { name: copy.back })).toBeVisible();
    await expect(page.getByTestId("compare-table")).toBeHidden();
    const phone = page.getByTestId("compare-phone");
    await expect(phone.locator("li")).toHaveCount(2);
    const box = page.getByRole("checkbox", { name: copy.differences });
    await expect(box).toBeChecked();
    const rows = page.getByTestId("compare-rows");
    const differs = rows.locator("[data-differs]");
    expect(await differs.count()).toBeGreaterThan(0);
    // Amber while the box is ticked, plain once it is not.
    const amber = () => differs.first().evaluate((el) => getComputedStyle(el).backgroundColor);
    const tinted = await amber();
    await box.uncheck();
    await expect.poll(amber).not.toBe(tinted);
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("/bn: no row twice, not even a spec written in English (desktop)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the table is the tablet and desktop layout");
  await page.goto(`/bn${PAIR}`);
  const labels = (await page.locator("tbody th[scope=row]").allTextContents()).map((l) =>
    l.trim().toLowerCase(),
  );
  expect(new Set(labels).size).toBe(labels.length);
  for (const english of ["brand", "warranty", "price", "rating", "availability", "model"]) {
    expect(labels).not.toContain(english);
  }
  expect(labels).toContain("ব্র্যান্ড");
});
