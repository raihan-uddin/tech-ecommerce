import { expect, test, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Docked compare tray (issue 152; T-02 198:2130, desktop T-10…T-13) on the mock Store API
// (E2E_MOCK=1): the browser's compare list (the same one the header counts) as chips with
// Compare Now and Clear, at most 4, a warning when the products are of different types, and it
// never covers the footer's links.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const LISTING = "/cctv-camera/ip-camera";
// prod_1 and prod_2 are IP cameras, prod_31 an NVR (e2e/mock/fixtures.ts).
const CAMERAS = ["prod_1", "prod_2"];
const NVR = "prod_31";

const tray = (page: Page) => page.getByRole("region", { name: "Products to compare" });

async function seed(page: Page, path: string, ids: string[]) {
  await page.goto(path);
  await page.evaluate((v) => localStorage.setItem("tn_compare", JSON.stringify(v)), ids);
  await page.reload();
}

test("no tray while the list is empty", async ({ page }) => {
  await page.goto(LISTING);
  await expect(page.getByTestId("product-grid")).toBeVisible();
  await expect(page.getByTestId("compare-tray")).toHaveCount(0);
});

test("cards fill the tray; chips remove one, Clear empties it (desktop)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "listing cards have the compare button from tablets up");
  await page.goto(LISTING);
  const buttons = page.getByTestId("product-grid").getByTestId("compare-toggle");
  await buttons.nth(0).click();
  await buttons.nth(1).click();
  await expect(tray(page)).toBeVisible();
  await expect(tray(page).getByText("Compare (2/4)")).toBeVisible();
  await expect(tray(page).getByRole("listitem")).toHaveCount(3); // 2 chips + "+ Add product"
  await expect(tray(page).getByRole("link", { name: "+ Add product" })).toBeVisible();
  // The header counts the same list.
  await expect(page.getByRole("link", { name: "Compare, 2 products" })).toBeVisible();
  await expect(page.getByTestId("compare-now")).toHaveAttribute("href", /^\/compare\?ids=.+,.+$/);
  // Sits at the bottom of the screen, centred, while the grid scrolls under it.
  const box = (await tray(page).boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(viewport.height - (box.y + box.height)).toBeGreaterThan(0);
  expect(viewport.height - (box.y + box.height)).toBeLessThan(40);
  expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(2);
  expect(await axeViolations(page)).toEqual([]);

  const first = (await tray(page).getByRole("listitem").first().innerText()).trim();
  await tray(page)
    .getByRole("button", { name: `Remove ${first} from comparison` })
    .click();
  await expect(tray(page).getByText("Compare (1/4)")).toBeVisible();
  await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "false");

  await tray(page).getByRole("button", { name: "Clear" }).click();
  await expect(page.getByTestId("compare-tray")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("tn_compare"))).toBeNull();
});

test("4 is the limit: no Add chip, and a fifth shows a message (desktop)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "listing cards have the compare button from tablets up");
  await page.goto(LISTING);
  const buttons = page.getByTestId("product-grid").getByTestId("compare-toggle");
  for (let i = 0; i < 4; i++) await buttons.nth(i).click();
  await expect(tray(page).getByText("Compare (4/4)")).toBeVisible();
  await expect(tray(page).getByRole("link", { name: "+ Add product" })).toHaveCount(0);
  await buttons.nth(4).click();
  const message = page.getByText("You can compare up to 4 products.");
  await expect(message).toBeVisible();
  await expect(tray(page).getByText("Compare (4/4)")).toBeVisible();
  // The message sits above the tray, not over it.
  const toastBox = (await message.boundingBox())!;
  const trayBox = (await tray(page).boundingBox())!;
  expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(trayBox.y);
});

test("tablet 834: after an add nothing covers the tray (no Added toast on listings)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "one tablet run is enough");
  await page.setViewportSize({ width: 834, height: 1112 });
  await page.goto(LISTING);
  await page.getByTestId("product-grid").getByTestId("compare-toggle").first().click();
  await expect(tray(page).getByText("Compare (1/4)")).toBeVisible();
  await expect(page.getByText("Added to compare")).toHaveCount(0);
  // Real clicks: they fail when another element sits on top (toBeVisible would not notice).
  await tray(page).getByText("Compare (1/4)").click();
  await tray(page)
    .getByRole("button", { name: /from comparison$/ })
    .first()
    .click();
  await expect(page.getByTestId("compare-tray")).toHaveCount(0);
});

test("a product the shop no longer has leaves the list, so count and chips agree", async ({
  page,
}) => {
  await seed(page, LISTING, ["prod_1", "prod_gone"]);
  await expect(tray(page).getByText("Compare (1/4)")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("tn_compare")))
    .toBe('["prod_1"]');
  await expect(page.getByRole("link", { name: "+ Add product" })).toBeVisible();
});

test("different product types show the same-category warning", async ({ page }) => {
  await seed(page, LISTING, CAMERAS);
  await expect(tray(page).getByText("Compare (2/4)")).toBeVisible();
  await expect(tray(page).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByTestId("compare-mixed")).toHaveText("");

  await seed(page, LISTING, [...CAMERAS, NVR]);
  await expect(page.getByTestId("compare-mixed")).toContainText("different categories");
  await expect(page.getByTestId("compare-now")).toHaveAttribute(
    "href",
    `/compare?ids=${[...CAMERAS, NVR].join(",")}`,
  );
});

test("never covers the footer's links: it stops above the footer", async ({ page }) => {
  await seed(page, LISTING, CAMERAS);
  await expect(tray(page)).toBeVisible();
  await page.locator("footer").scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const trayBox = (await tray(page).boundingBox())!;
  const footerBox = (await page.locator("footer").first().boundingBox())!;
  expect(trayBox.y + trayBox.height).toBeLessThanOrEqual(footerBox.y);
});

test("phones: one column above the bottom bar, and the tray in বাংলা", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the phone layout");
  await seed(page, `/bn${LISTING}`, CAMERAS);
  const region = page.getByRole("region", { name: "তুলনার পণ্য" });
  await expect(region.getByText("তুলনা (2/4)")).toBeVisible();
  await expect(region.getByRole("link", { name: "এখনই তুলনা করুন" })).toHaveAttribute(
    "href",
    `/bn/compare?ids=${CAMERAS.join(",")}`,
  );
  const box = (await region.boundingBox())!;
  const viewport = page.viewportSize()!;
  // Full width inside the gutters, and clear of the fixed bottom navigation (64 px).
  expect(box.width).toBeGreaterThan(viewport.width - 40);
  expect(box.y + box.height).toBeLessThan(viewport.height - 64);
  expect(await axeViolations(page)).toEqual([]);
});
