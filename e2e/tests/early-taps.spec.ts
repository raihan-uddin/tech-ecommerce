import { expect, test, type Locator, type Page } from "@playwright/test";
import { holdScripts } from "./helpers.ts";

// A tap or a choice made before the page's scripts are ready must not get lost: a filter or sort
// change goes to the server as a normal form, a button's tap is kept and answered once it can be.
// Scripts are held back, so every first tap here falls in that moment.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const LISTING = "/cctv-camera/ip-camera";
const TITLE = "Hikvision IPC2102-4MP IP Camera";

/** Opens the page with its scripts held back; returns the release. */
async function early(page: Page, path: string, shown = "product-grid") {
  const release = await holdScripts(page);
  await page.goto(path, { waitUntil: "commit" });
  await expect(page.getByTestId(shown).filter({ visible: true })).toBeVisible();
  return release;
}

/** Full page loads from now on: the scripts that are ready change the listing without one. */
function pageLoads(page: Page) {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) urls.push(r.url());
  });
  return urls;
}

test("a sort chosen before the scripts are ready is applied", async ({ page }) => {
  const release = await early(page, LISTING);
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  release();
  await expect(page.getByLabel("Sort by")).toHaveValue("price_asc");
});

test("a filter ticked before the scripts are ready is applied", async ({ page, isMobile }) => {
  test.skip(isMobile, "the sidebar is desktop only");
  const release = await early(page, LISTING);
  await page.getByRole("checkbox", { name: /^In Stock/ }).check();
  await expect(page).toHaveURL(/in_stock=1/);
  release();
  await expect(page.getByRole("checkbox", { name: /^In Stock/ })).toBeChecked();
  // Back is a page load here: the browser may fill in the tick again (issue 1983).
  await page.goBack();
  await expect(page).not.toHaveURL(/in_stock/);
  await expect(page.getByRole("checkbox", { name: /^In Stock/ })).not.toBeChecked();
});

test("a tap on Filters before the scripts are ready opens the sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phones and tablets only");
  const release = await early(page, LISTING);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  release();
  await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
});

test("a click on Quick view before the scripts are ready opens it", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop pointers only");
  const release = await early(page, `${LISTING}?limit=60`);
  await page.getByRole("article").filter({ hasText: TITLE }).hover();
  await page.getByRole("button", { name: `Quick view: ${TITLE}` }).click();
  release();
  await expect(page.getByRole("dialog", { name: TITLE })).toBeVisible();
});

for (const key of ["Enter", "Space"]) {
  test(`${key} on Filters before the scripts are ready opens the sheet`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "phones and tablets only");
    const release = await early(page, LISTING);
    const button = page.getByRole("button", { name: "Filters", exact: true });
    await button.focus();
    await page.keyboard.press(key);
    release();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet).toBeVisible();
    // Keyboard and screen reader users are in the sheet, and back on the button after it.
    await expect(sheet.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(button).toBeFocused();
  });
}

test("a tap on Menu before the scripts are ready opens the menu", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phones and tablets only");
  const release = await early(page, LISTING);
  const menu = page.getByRole("button", { name: "Menu" }).first();
  await menu.click();
  release();
  await expect(page.locator(`dialog#${await menu.getAttribute("aria-controls")}`)).toBeVisible();
});

test("a tap on the delivery area before the scripts are ready shows the areas", async ({
  page,
}) => {
  const release = await early(page, "/dahua-ipc2110-3mp", "delivery-card");
  const card = page.getByTestId("delivery-card").filter({ visible: true });
  await card.getByRole("button", { name: /Change$/ }).click();
  release();
  await expect(card.getByRole("radio").first()).toBeVisible();
});

test("a tap is not answered after leaving the page and coming back", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phones and tablets only");
  const release = await early(page, LISTING);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.goto("/cctv-camera", { waitUntil: "commit" });
  await expect(page.getByTestId("product-grid")).toBeVisible();
  await page.goBack({ waitUntil: "commit" });
  await expect(page).toHaveURL(/\/ip-camera$/);
  release();
  // The listing reacts again, and the sheet stays closed.
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page.getByRole("dialog", { name: "Filters" })).toHaveCount(0);
});

test("only the last early tap counts", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phones and tablets only");
  const release = await early(page, LISTING);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("heading", { level: 1 }).click();
  release();
  // The listing reacts again, and the sheet stays closed.
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page.getByRole("dialog", { name: "Filters" })).toHaveCount(0);
});

/** React answers `field` itself from here on; an idle network does not say so on a busy machine. */
const ready = (field: Locator) =>
  expect
    .poll(() =>
      field.evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps"))),
    )
    .toBe(true);

test("once the scripts are ready a choice is applied once, without a page load", async ({
  page,
}) => {
  await page.goto(LISTING);
  await ready(page.getByLabel("Sort by"));
  const loads = pageLoads(page);
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page.getByLabel("Sort by")).toHaveValue("price_asc");
  expect(loads).toEqual([]);
  await page.goBack();
  await expect(page).not.toHaveURL(/sort=/); // one step back, so one entry was added
});

test("once the scripts are ready a ticked filter is sent once", async ({ page, isMobile }) => {
  test.skip(isMobile, "the sidebar is desktop only");
  await page.addInitScript(() => {
    const w = window as { submits?: number };
    window.addEventListener("submit", () => (w.submits = (w.submits ?? 0) + 1), true);
  });
  const requests: string[] = [];
  page.on("request", (r) => {
    const { rsc, "next-router-prefetch": prefetch } = r.headers();
    if (rsc && !prefetch && r.url().includes("in_stock=1")) requests.push(r.url());
  });
  await page.goto(LISTING);
  const box = page.getByRole("checkbox", { name: /^In Stock/ });
  await ready(box);
  const loads = pageLoads(page);
  await box.check();
  await expect(page).toHaveURL(/in_stock=1/);
  await expect(page.getByRole("link", { name: /In Stock/ }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as { submits?: number }).submits)).toBe(1);
  expect(requests).toHaveLength(1);
  expect(loads).toEqual([]);
  await page.goBack();
  await expect(page).not.toHaveURL(/in_stock/);
  await expect(box).not.toBeChecked();
});
