import { expect, test } from "@playwright/test";

// Product page extras (issue 907): Frequently Bought Together from the staff's `bought_with`,
// the product video (a YouTube link) and the desktop Similar Products side list. Mock product
// i = 14 lists an NVR, the per-metre cable and an out-of-stock NVR, and has a video; i = 1 has
// none of them. Prices: own ৳13,400, NVR ৳27,850, cable ৳45 a metre.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const WITH = "/imou-ipc2114-4mp";
const WITHOUT = "/uniview-ipc2101-3mp";

test("bought together: sellable picks only, a live total, and Add all puts them in the cart", async ({
  page,
}) => {
  await page.goto(WITH);
  const card = page.getByTestId("bought-together");
  await expect(card.getByRole("heading", { name: "Frequently Bought Together" })).toBeVisible();
  const boxes = card.getByRole("checkbox");
  // The out-of-stock NVR is left out.
  await expect(boxes).toHaveCount(2);
  await expect(card).not.toContainText("NVR4132");
  for (const box of await boxes.all()) await expect(box).toBeChecked();
  await expect(card.getByText("per metre")).toBeVisible();
  await expect(card.getByTestId("bundle-total")).toHaveText("৳41,295");
  const add = card.getByRole("button", { name: "Add All 3 to Cart" });
  await expect(add).toBeVisible();

  // Untick the cable: total and button follow.
  await card.getByRole("checkbox", { name: /CAT6/ }).uncheck();
  await expect(card.getByTestId("bundle-total")).toHaveText("৳41,250");
  await card.getByRole("button", { name: "Add All 2 to Cart" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("IPC2114");
  await expect(drawer).toContainText("NVR4131");
  await expect(drawer).not.toContainText("CAT6");
});

test("bought together, /bn: Bangla labels, Latin digits", async ({ page }) => {
  await page.goto(`/bn${WITH}`);
  const card = page.getByTestId("bought-together");
  await expect(card.getByRole("heading", { name: "প্রায়ই একসাথে কেনা হয়" })).toBeVisible();
  await expect(card.getByTestId("bundle-total")).toHaveText("৳41,295");
  await expect(card.getByRole("button", { name: "3টিই কার্টে যোগ করুন" })).toBeVisible();
});

test("video: opens the YouTube page in a new tab; desktop thumb, phone link", async ({
  page,
  isMobile,
}) => {
  await page.goto(WITH);
  const href = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const link = isMobile
    ? page.getByRole("link", { name: /Watch the video/ }).filter({ visible: true })
    : page.getByTestId("video-thumb");
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", href);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  // No player or frame on the page (the CSP allows none).
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("without picks or a video, neither shows (and no 360° view anywhere)", async ({ page }) => {
  await page.goto(WITHOUT);
  await expect(page.getByTestId("bought-together")).toHaveCount(0);
  await expect(page.getByTestId("video-thumb")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Watch the video/ })).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toMatch(/360/);
});

test("similar side list: desktop only, other products than the grid, no Compare", async ({
  page,
  isMobile,
}) => {
  await page.goto(WITHOUT);
  const side = page.getByTestId("similar-side");
  if (isMobile) {
    await expect(side).toBeHidden();
    return;
  }
  await expect(side.getByRole("heading", { name: "More similar products" })).toBeVisible();
  const sideLinks = await side
    .getByRole("link")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  expect(sideLinks.length).toBeGreaterThan(0);
  expect(sideLinks.length).toBeLessThanOrEqual(4);
  const gridLinks = await page
    .locator("main a[href]")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  // Each side product appears once on the page: not also in the related grid.
  for (const h of sideLinks) expect(gridLinks.filter((g) => g === h)).toHaveLength(1);
  await expect(side).not.toContainText(/compare/i);
});
