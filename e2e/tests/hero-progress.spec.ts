import { expect, test } from "@playwright/test";

// Home carousel progress (owner, 16 Dec): the active tab's fill shows the time until the next
// slide, freezes while rotation is paused (hover, Pause) and continues from the same point.
const fill = (page: import("@playwright/test").Page) =>
  page.locator("[data-carousel-progress]:visible").first();
const state = (page: import("@playwright/test").Page) =>
  fill(page).evaluate((el) => getComputedStyle(el).animationPlayState);
const scale = (page: import("@playwright/test").Page) =>
  fill(page).evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);

test("carousel progress fills, freezes on hover and Pause, then continues", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const region = page.locator('[aria-roledescription="carousel"]').first();
  test.skip(
    (await page.locator("[data-carousel-progress]").count()) === 0,
    "this client has no rotating artwork carousel",
  );
  await expect(fill(page)).toBeVisible();
  await expect.poll(() => state(page)).toBe("running");
  await page.waitForTimeout(800);
  const before = await scale(page);
  expect(before).toBeGreaterThan(0);

  if (!isMobile) {
    // A mouse over the slider holds rotation and the fill.
    await region.hover();
    await expect.poll(() => state(page)).toBe("paused");
    const held = await scale(page);
    await page.waitForTimeout(700);
    expect(Math.abs((await scale(page)) - held)).toBeLessThan(0.02);
    await page.mouse.move(0, 0);
    await expect.poll(() => state(page)).toBe("running");
    // It continues from where it stopped, not from zero.
    expect(await scale(page)).toBeGreaterThanOrEqual(held - 0.02);
  }

  // Pause freezes it until Play.
  await page.locator("[data-carousel-pause]:visible").first().click();
  await page.mouse.move(0, 0);
  await expect.poll(() => state(page)).toBe("paused");
  await page.locator("[data-carousel-pause]:visible").first().click();
  await page.mouse.move(0, 0);
  await expect.poll(() => state(page)).toBe("running");
});

test("no progress fill with reduced motion (no rotation then)", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(`${test.info().project.use.baseURL ?? ""}/`);
  await expect(page.locator("[data-carousel-progress]")).toHaveCount(0);
  await context.close();
});
